// The sandbox part of the Sleutel server: calling it, and what it says it offers.
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { renderModes } from '../ui/modes.js';
import { isDeviceKey } from '../paired/registry.js';
import { serverWords, SIGNED_OUT_ELSEWHERE } from '../core/server.js';
import { chatComputers, envNet, envPkgs, NET_TEXT } from './envs.js';

// Why the sandbox of the server cannot run commands now, from the last answer to sbxLoad: '' (it answered, or it was not
// asked yet), 'none' (the server has no sandbox: the API itself answered 503, api/lib/sandbox.js; a page of nginx with
// that status is a server that did not answer properly, and install.sh would not help there), 'auth' (the sign-in to
// this site ran out: sbxCall) or 'down' (it did not answer: any other failure). sbxTriedAt: when that answer came. The
// pills, the Computer menu and Settings say it where the person looks, and a reply is offered no command that could
// not run (sandbox/tool.js offerNow); a minute after a failure the pills ask again (sandbox/menu.js computerPill).
export let sbxDown = '', sbxTriedAt = 0;
// The failure of the last sbxLoad that failed (null once the server answered): what the page says where the sandbox's
// offer is needed and not there (sandbox/editor.js editEnv).
export let sbxLastError = null;
// What the sandbox's places say of a failure of the Sleutel server: the words of core/server.js serverWords, where a
// sign-in that ran out is renewed in another tab. None of them has a Reload of its own, as Shared links has none
// (features/shares.js), and a reload would end a private chat that is open, and its sandboxes with their files
// (features/private.js), without asking; the terminal and the steps of a command say it the same way.
export const sbxWords = (e, o = {}) => serverWords(e, { ...o, elsewhere: true });
// What the page says when the last sbxLoad got no offer (Settings › Computer › Running now, and sandbox/editor.js
// editEnv, which adds when to try again as it draws nothing): a server without a sandbox (sbxDown 'none'); the Sleutel
// server not reached (no status), a sign-in to this site that ran out (auth) or a page of nginx or Cloudflare in the
// API's place (page) in the words of sbxWords; and any other failure (the API's own words that its sandbox does not
// answer) as a sandbox computer that does not answer.
export const NO_SANDBOX = 'This Sleutel server has no sandbox. Whoever runs the server can add it by running install.sh again.';
export const sbxDownWords = (later = false) => sbxDown === 'none' ? NO_SANDBOX
  : sbxLastError && (sbxLastError.auth || !sbxLastError.status || sbxLastError.page) ? sbxWords(sbxLastError)
    : 'The sandbox computer could not be reached.' + (later ? ' Try again in a moment.' : '');
// The model of a reply in this chat can be offered the computer: it is on, the server is there, and the chat has a
// computer switched on (sandbox/envs.js chatComputers): one whose last one was switched off runs no commands. On a server
// without a sandbox only a paired device can run them; but a sandbox can be added there (install.sh run again), so a
// minute after the server last said it has none, a reply asks again (sandbox/tool.js sandboxOffer).
const NONE_AGAIN = 60000;
export const sandboxReady = (chat, prov) => !!(S.sandbox && S.sandbox.on && SYNC.on() && !SYNC.paused() && chat && chatComputers(chat).length
  && !(sbxDown === 'none' && Date.now() - sbxTriedAt < NONE_AGAIN && !chatComputers(chat).some(isDeviceKey)));
/* ---- what the server offers ---- */
// Cloudflare's pages that say it never reached the Sleutel server (sbxCall).
const NEVER_REACHED = [521, 523, 525, 526];
// A request that got no answer at all and was not stopped (no connection, or one that broke before the answer came)
// says so in the words of the page, never the browser's own ('Failed to fetch'): unreached, without a status. Whether
// it reached the server first, the page cannot tell (lostWhy). A Stop stays an AbortError.
// A sign-in to this site that ran out, read as core/server.js api() and chat/api.js apiError read it: Cloudflare Access
// answers with a redirect to its sign-in page, which comes back unfollowed (redirect: 'manual', opaqueredirect), or the
// API answers 401 with no type of error (api/lib/app.js: 'Not signed in through Cloudflare Access'). The request never
// reached the Sleutel server, so nothing ran: auth, without a status, in the words for a place that a reload would end
// (a command of a reply, the terminal), which Settings › Computer says too (sbxWords).
// The runner's own 401 ('no': the API and the runner do not agree on RUNNER_TOKEN), which the API passes on, is a
// refusal of the server, not a sign-in.
const signedOut = () => Object.assign(new Error(SIGNED_OUT_ELSEWHERE), { auth: true });
// Whether the answer res (with its JSON j, when it had any) is such a sign-in that ran out.
const signInRanOut = (res, j) => res.type === 'opaqueredirect' || (res.status === 401 && !(j && j.error && typeof j.error === 'object' && j.error.type) && !(j && j.error === 'no'));
export async function sbxCall(route, body, signal) {
  let res;
  try {
    res = await fetch('/api/sandbox/' + route, { method: 'POST', credentials: 'same-origin', redirect: 'manual', signal, headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body || {}) });
  } catch (e) {
    if ((e && e.name === 'AbortError') || (signal && signal.aborted)) throw e;
    throw Object.assign(new Error('the Sleutel server could not be reached'), { unreached: true });
  }
  if (res.type === 'opaqueredirect') throw signedOut();
  let notJson = false;
  const j = await res.json().catch(() => { notJson = true; return { error: `HTTP ${res.status}` }; });
  if (signInRanOut(res, j)) throw signedOut();
  // lost: the server says the command may have run although it could not give its answer (api/lib/sandbox.js). A 5xx
  // that is no JSON is not an answer of the API (its own failures are JSON, api/lib/http.js listener) but a page of what
  // stands in front of it: nginx's 502, 503 or 504 (the API restarted while the command ran, say), or Cloudflare's 520 to
  // 524 (524: the API gave no answer within 100 seconds, while a run may take 110; 520: the connection broke after the
  // request went). Most of those pages may come before or after the request reached the API, and the page cannot tell
  // which, so the command may have run, and why says so (sandbox/tool.js lostOn). Cloudflare's 521, 523, 525 and 526 say
  // it never reached the server (it refused the connection, could not be reached, or no secure connection to it could
  // be made): the request never went, so nothing ran. Its 530 comes with a 1xxx error, some of which (that of a worker)
  // may come after the request went, so it may have run.
  const gateway = notJson && res.status >= 500 && !NEVER_REACHED.includes(res.status);
  // said: the server's own words of a failure, as api() gives them (core/server.js serverWords reads them); an answer that
  // is no JSON (a page of nginx or Cloudflare) has none, and is a page.
  const said = notJson ? { page: true } : j && typeof j.error === 'string' ? { said: j.error } : {};
  if (!res.ok) throw Object.assign(new Error(j.error || `HTTP ${res.status}`), { status: res.status, ...said, ...(j.lost === true ? { lost: true } : gateway ? { lost: true, why: `the Sleutel server answered ${res.status} instead` } : {}) });
  return j;
}
// The error a failed answer res of the sandbox part of the server stands for, read as sbxCall reads one, for a request
// whose good answer is no JSON (sandbox/tool.js sandboxDownload: the bytes of a file): a sign-in to this site that ran
// out (auth), else its status with the server's own words (said) or, for an answer that is no JSON, page. Its body is
// read only when the answer says it is JSON, and for BODY_MS at most, as core/server.js api() reads one: a page of nginx
// or Cloudflare is a page at once, and a body that stalls after its headers fails as a page instead of never.
const BODY_MS = 5000;
export async function sbxFailure(res) {
  if (res.type === 'opaqueredirect') return signedOut();
  let j = null, page = true;
  if ((res.headers.get('content-type') || '').includes('application/json')) {
    let timer;
    try { j = await Promise.race([res.json(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), BODY_MS); })]); page = false; }
    catch { j = null; }
    finally { clearTimeout(timer); }
  } else { try { if (res.body) res.body.cancel().catch(() => {}); } catch {} }
  if (signInRanOut(res, j)) return signedOut();
  const said = j && typeof j.error === 'string' ? j.error : '';
  return Object.assign(new Error(said || `HTTP ${res.status}`), { status: res.status, ...(page ? { page: true } : said ? { said } : {}) });
}
// Whether the failed request err of a command (a run) may have reached the sandbox, and why its answer was lost: a
// request that got no answer while the browser was online (online: read before it went) may have, as the connection
// can break after it went; so may one the server says it lost (a 504 or 502 with lost, api/lib/sandbox.js) and one a
// page of nginx or Cloudflare answered (sbxCall). It sets err.lost and err.why for those, and gives err back. Offline
// when it went, nothing left this device: err is what it was. So is a sign-in that ran out (sbxCall: auth), which the
// Sleutel server never got.
export function lostWhy(err, online) {
  if (!err || typeof err !== 'object' || err.auth) return err;
  if (online && !err.status && (err.unreached || err.name === 'TypeError')) { err.lost = true; if (!err.why) err.why = 'the connection to the Sleutel server broke'; }
  if (err.lost && !err.why && err.status === 504) err.why = 'it did not answer in time';
  if (err.lost && !err.why && err.status === 502) err.why = 'it stopped answering while the command ran';
  return err;
}
// Images, network modes, limits and this user's sandboxes. Kept for a minute; detail also asks how each sandbox's setup stands.
export let sbxInfo = null, sbxInfoAt = 0, sbxInfoBusy = null;
export function sbxLoad(fresh, detail) {
  if (!SYNC.on()) return Promise.resolve(null);
  if (!fresh && sbxInfo && Date.now() - sbxInfoAt < 60000) return Promise.resolve(sbxInfo);
  if (sbxInfoBusy && !fresh) return sbxInfoBusy;
  const p = sbxCall('status', { detail: !!detail }).then(j => { sbxInfo = j; sbxInfoAt = Date.now(); sbxLastError = null; heard(''); return j; },
    err => { sbxLastError = err || new Error('no answer'); heard(err && err.auth ? 'auth' : err && err.status === 503 && !err.page ? 'none' : 'down'); return null; })
    .finally(() => { if (sbxInfoBusy === p) sbxInfoBusy = null; });
  return sbxInfoBusy = p;
}
// Every answer says whether the sandbox can run commands; the pills are drawn again when that changed.
function heard(down) {
  sbxTriedAt = Date.now();
  if (down === sbxDown) return;
  sbxDown = down; renderModes();
}
export const sbxNew = () => !!(sbxInfo && Array.isArray(sbxInfo.images));   // false: the server is older and only knows the default sandbox
export const sbxHas = f => !!(sbxInfo && Array.isArray(sbxInfo.features) && sbxInfo.features.includes(f));   // packages, workdir, usage, stop
// How many sandboxes the server lets one person have at a time, and so how many computers one message can use: what the
// server said, or 3 while it has not said (runner/lib/config.js MAX_PER_USER).
export const sbxPerUser = () => { const n = sbxInfo && sbxInfo.limits && sbxInfo.limits.perUser; return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 3; };
export const imageTitle = key => { const im = sbxNew() && sbxInfo.images.find(i => i.key === (key || 'base')); return im ? im.title : (key || 'base') === 'base' ? 'Base' : key === 'dev' ? 'Development' : key; };
export const envSummary = e => `${imageTitle(e.image)} image${envPkgs(e) ? ` with ${envPkgs(e)} extra package${envPkgs(e) > 1 ? 's' : ''}` : ''} · ${NET_TEXT[envNet(e)]} · ${e.scope === 'shared' ? 'one workspace for all chats, kept on disk' : e.storage === 'disk' ? 'a sandbox per chat, on disk' : 'a sandbox per chat, in memory'}`;
