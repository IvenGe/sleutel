// The page's calls about the paired devices of its account (/api/paired/*, signed in as every route), their list kept
// for 30 seconds, and two things the server says for everyone: the release of the Sleutel client its checkout names,
// and what its updater did last. The page never speaks the client protocol: it only reads the version that a client
// reads too (GET /api/client/version, which needs no signature).
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';

const LIST_MS = 30e3, CALL_MS = 20e3;
// A failure of a route of the page, in the words the rest of the page has for it (core/server.js serverWords): no
// status (the server not reached, or this device offline), auth (the sign-in to this site ran out), timedOut (the
// server took the request and gave no answer within the time limit), the status with the server's own text (said) or
// with a page in its place (page: nginx or Cloudflare), and noApi (an answer that is no JSON, in the place of the API).
// A sign-in that ran out says to sign in again in another tab (elsewhere), as Settings › Computer and Shared links say
// it: Settings can be open over a private chat, which a reload would end.
const failure = fields => { const e = Object.assign(new Error(''), fields); e.message = serverWords(e, { elsewhere: true }); return e; };
// The sign-in to this site ran out: Cloudflare Access answers with a redirect to its sign-in page, which the browser
// gives unfollowed (redirect: 'manual': opaqueredirect; Node gives the redirect itself), or the API answers 401 with no
// type of error (api/lib/app.js: 'Not signed in through Cloudflare Access'). Nothing reached the Sleutel server.
const redirected = res => res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
const signedOut = (res, j) => res.status === 401 && !(j && j.error && typeof j.error === 'object' && j.error.type);
// The end of a request: the server may take it and never answer (an API that restarts behind nginx, a connection the
// browser does not see break), and then the page waits no longer than ms; a fetch it ends throws with timedOut.
const endOf = ms => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);
const ended = e => !!e && (e.name === 'TimeoutError' || e.name === 'AbortError');
// The answer of a route: its JSON, or a failure as above. A body that does not come within the time limit ends too.
async function answerOf(res) {
  if (redirected(res)) throw failure({ auth: true });
  let j = null;
  try { j = await res.json(); } catch (e) { if (ended(e)) throw failure({ timedOut: true }); j = null; }
  if (signedOut(res, j)) throw failure({ auth: true });
  if (res.ok && j && typeof j === 'object') return j;
  if (res.ok) throw failure({ noApi: true, status: res.status });
  const said = j && typeof j === 'object' && typeof j.error === 'string' ? { said: j.error } : j ? {} : { page: true };
  throw failure({ status: res.status, ...said });
}

// A route of the page. Gives the answer, or throws an error whose message says what went wrong (serverWords): a refusal
// the server says in a sentence keeps it, as those are written for people ('You made 10 pairing codes in the last
// hour…'), and the status goes along; a full disk (507) has the words for it, a sign-in that ran out says to sign in
// again in another tab (these routes are those of Settings and the Pair a device dialog, which a private chat can be
// open under), and a request never answered ends after ms
// (20 seconds) with the words of a server that did not answer in time. The server's own text goes along as said, and an
// answer that is no JSON (a page of nginx or Cloudflare) is a page, as core/server.js api() has them.
export async function pairedCall(route, body = {}, ms = CALL_MS) {
  let res;
  try {
    res = await fetch('/api/paired/' + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal: endOf(ms),
      headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) });
  } catch (e) { throw failure(ended(e) ? { timedOut: true } : {}); }
  return answerOf(res);
}

// The devices of the account as the server last listed them ({ devices, pausedAll }), kept for 30 seconds, so that a
// page drawn again (after a sync, a change) does not ask again each time. A change made here forgets it (forgetList):
// an answer that was on its way before the change is then not kept.
let list = null, at = 0, busy = null, round = 0;
const isDevice = d => !!d && typeof d === 'object' && typeof d.id === 'string' && /^pd-[0-9a-z]{16}$/.test(d.id);
const readList = j => ({ devices: Array.isArray(j && j.devices) ? j.devices.filter(isDevice).map(d => ({ ...d, name: typeof d.name === 'string' && d.name ? d.name : 'Device' })) : [],
  pausedAll: !!(j && j.pausedAll === true) });
export const listNow = () => list;
export const listFresh = () => !!list && Date.now() - at < LIST_MS;
export function pairedList(fresh = false) {
  if (!SYNC.on()) return Promise.resolve(null);
  if (!fresh && listFresh()) return Promise.resolve(list);
  if (busy) return busy;
  const mine = round;
  const p = fetch('/api/paired', { credentials: 'same-origin', cache: 'no-store', redirect: 'manual', signal: endOf(CALL_MS) })
    .catch(e => { throw failure(ended(e) ? { timedOut: true } : {}); })
    .then(answerOf)
    .then(j => { const l = readList(j); if (mine === round) { list = l; at = Date.now(); } return l; })
    .finally(() => { if (busy === p) busy = null; });
  return busy = p;
}
export function forgetList() { round++; at = 0; busy = null; }
// What a change made here did to the list, until the server lists it again.
export function changeList(fn) { if (list) fn(list); forgetList(); }

// The release of the Sleutel client this server's checkout names (clients/VERSION): '0.4.0', 'none' until the first
// release, or null when it could not be told (no answer, or one that is no version). Asked only once the page's own
// checkout names a release (paired/registry.js).
export async function clientVersion() {
  try {
    const r = await fetch('/api/client/version', { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
    const j = r.ok ? await r.json() : null, v = j && typeof j.version === 'string' ? j.version : '';
    return /^(none|\d{1,6}\.\d{1,6}\.\d{1,6})$/.test(v) ? v : null;
  } catch { return null; }
}

// What the server's updater wrote last (update.sh write_status, served by nginx next to the page as /update.json), or
// null: a server without it answers with the page itself, or not at all. Never from a cache.
export async function updaterStatus() {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
  try {
    const r = await fetch('/update.json', { cache: 'no-store', redirect: 'manual', signal: stop.signal });
    if (!r.ok) return null;
    const text = await r.text();
    if (!/^\s*\{/.test(text)) return null;
    const j = JSON.parse(text);
    return j && typeof j === 'object' && !Array.isArray(j) ? j : null;
  } catch { return null; } finally { clearTimeout(t); }
}
