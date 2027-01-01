// The Sleutel server: the calls to its API, and what the answer means when it is not the data that was asked for.

// Gives the JSON the server answers with. Throws an error with auth set when nobody is signed in any more (the
// sign-in page answers in place of the API), with noApi set when there is no API behind this page, and for every other
// failure an error 'HTTP <status>' with its status; a refusal the caller can act on (409: a conflict or the lock, 413:
// too large, 507: the server is full) carries the JSON the server said it with as body (null when it sent none). Every
// failure whose answer is JSON with a text as its error carries that text as said, and one whose answer is no JSON at all
// carries page, so that serverWords tells the server's own sentence from a page of nginx or Cloudflare in its place.
// The body of a failure is read only when the answer says it is JSON, and for a few seconds at most (BODY_MS): a page
// whose body stalls after its headers (a 502 that never ends) fails at once, as a failure did before the server's words
// were read, also for a caller that passes no signal (a round of sync).
// signal (an AbortSignal, optional) stops a request that should not be waited for longer.
const SAYS_WHY = new Set([409, 413, 507]), BODY_MS = 5000;
async function failureOf(r) {
  if (!(r.headers.get('content-type') || '').includes('application/json')) {
    try { if (r.body) r.body.cancel().catch(() => {}); } catch {}
    return { j: null, page: true };
  }
  let timer;
  try { return { j: await Promise.race([r.json(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), BODY_MS); })]), page: false }; }
  catch { return { j: null, page: true }; }
  finally { clearTimeout(timer); }
}
export async function api(method, path, body, signal) {
  const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal,
    headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
  if (!r.ok) {
    const { j, page } = await failureOf(r);
    const said = j && typeof j === 'object' && typeof j.error === 'string' ? { said: j.error } : {};
    throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, body: SAYS_WHY.has(r.status) ? j : null, ...said, ...(page ? { page: true } : {}) });
  }
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('application/json')) throw Object.assign(new Error('no api'), { noApi: true });
  return r.json();
}
// A call whose answer is told whatever its status, for the files kept on the server (core/stored.js): bytes go out as
// application/octet-stream (body: a Uint8Array) or JSON goes out (json), and what comes back is { status, json } for a
// JSON answer or { status, bytes } for the bytes of a file (range: [first, last] of them). Throws as api() does when
// nobody is signed in any more or when there is no API behind this page; a network failure throws as fetch does.
export async function apiBytes(method, path, { body, json, headers = {}, range, signal } = {}) {
  const h = { ...headers };
  if (body !== undefined) Object.assign(h, { 'content-type': 'application/octet-stream', 'x-sleutel': '1' });
  else if (json !== undefined) Object.assign(h, { 'content-type': 'application/json', 'x-sleutel': '1' });
  if (range) h.range = `bytes=${range[0]}-${range[1]}`;
  const r = await fetch('/api' + path, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', signal, headers: h,
    body: body !== undefined ? body : json !== undefined ? JSON.stringify(json) : undefined });
  if (r.type === 'opaqueredirect' || r.status === 401) throw Object.assign(new Error('signed out'), { auth: true });
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('application/json')) { let j = null; try { j = await r.json(); } catch {} return { status: r.status, json: j }; }
  if (ct.includes('application/octet-stream')) return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  throw Object.assign(new Error('no api'), { noApi: true, status: r.status });
}

// Signed out of this site: the sign-in to it (Cloudflare Access) ran out. Where the page can load again, reloading signs
// in again (SIGNED_OUT); where a reload would lose what is going on (a private chat, a command of a reply, an agent), the
// person signs in from another tab and this page goes on (SIGNED_OUT_ELSEWHERE).
export const SIGNED_OUT = 'You are signed out of this site. Reload the page to sign in again.';
export const SIGNED_OUT_ELSEWHERE = 'You are signed out of this site. Open this site in another tab to sign in again.';
// What went wrong with a call to the Sleutel server, in one sentence, the same wherever the page says it: e is the error of
// api(), apiBytes(), sandbox/api.js sbxCall, paired/api.js pairedCall or paired/run.js post. gone: the caller's words for
// something the server no longer has (404, 410); refused: the caller's words for a refusal the server said in no sentence
// of its own; elsewhere: a place with no Reload of its own (shared links), where a sign-in that ran out is renewed in
// another tab, which keeps this page and a private chat that is open (SIGNED_OUT_ELSEWHERE). A refusal the server said in
// a sentence (said: it starts with a capital and holds a space) is given as it is, as the server writes those for people.
// The API's bare words are none (BARE): 'Not found', 'Bad request', 'POST only' and 'Missing X-Sleutel header' of its
// routes, and 'Server error', what its listener answers for a failure it has no words for (api/lib/http.js), which says
// no more than a page of nginx or Cloudflare in the server's place (page: an answer that is no JSON, of any status, such
// as nginx's 502 or a 429 of its rate limit), which is no proper answer. A sentence needs no full stop: the runner's
// 'Docker did not answer within 60 seconds' has none.
const BARE = /^(?:Not found|Bad request|POST only|Missing X-Sleutel header|Server error|HTTP \d{3})$/;
// Exported for the words of paired/run.js, which are a part of a sentence of their own ('Sleutel could not send it: …').
export const sentenceOf = t => typeof t === 'string' && /^[A-Z]/.test(t) && t.includes(' ') && !BARE.test(t);
export const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';
export function serverWords(e, { gone, refused, elsewhere } = {}) {
  const status = e && Number.isInteger(e.status) ? e.status : 0;
  if (e && e.auth) return elsewhere ? SIGNED_OUT_ELSEWHERE : SIGNED_OUT;
  if (e && e.timedOut) return 'The Sleutel server did not answer in time. Try again in a moment.';
  if (e && e.noApi && status < 500) return 'The Sleutel server did not answer properly. Try again in a moment.';
  if (!status) return typeof navigator !== 'undefined' && navigator && navigator.onLine === false ? 'This device is offline. Try again once it is back online.'
    : 'The Sleutel server could not be reached. Try again in a moment.';
  if (status === 507) return NO_ROOM;
  if (e.page || status >= 500) return sentenceOf(e.said) ? e.said : `The Sleutel server did not answer properly (error ${status}). Try again in a moment.`;
  if ((status === 404 || status === 410) && gone) return gone;
  return sentenceOf(e.said) ? e.said : refused || `The Sleutel server refused this (error ${status}).`;
}
