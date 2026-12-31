// The sandbox part of the Sleutel server: calling it, and what it says it offers.
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { renderModes } from '../ui/modes.js';
import { isDeviceKey } from '../paired/registry.js';
import { chatComputers, envNet, envPkgs, NET_TEXT } from './envs.js';

// Why the sandbox of the server cannot run commands now, from the last answer to sbxLoad: '' (it answered, or it was not
// asked yet), 'none' (the server has no sandbox: the API answered 503, api/lib/sandbox.js) or 'down' (it did not answer:
// any other failure). sbxTriedAt: when that answer came. The pills, the Computer menu and Settings say it where the
// person looks, and a reply is offered no command that could not run (sandbox/tool.js offerNow).
export let sbxDown = '', sbxTriedAt = 0;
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
export async function sbxCall(route, body, signal) {
  const res = await fetch('/api/sandbox/' + route, { method: 'POST', credentials: 'same-origin', signal, headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body || {}) });
  let notJson = false;
  const j = await res.json().catch(() => { notJson = true; return { error: `HTTP ${res.status}` }; });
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
  if (!res.ok) throw Object.assign(new Error(j.error || `HTTP ${res.status}`), { status: res.status, ...(j.lost === true ? { lost: true } : gateway ? { lost: true, why: `the Sleutel server answered ${res.status} instead` } : {}) });
  return j;
}
// Images, network modes, limits and this user's sandboxes. Kept for a minute; detail also asks how each sandbox's setup stands.
export let sbxInfo = null, sbxInfoAt = 0, sbxInfoBusy = null;
export function sbxLoad(fresh, detail) {
  if (!SYNC.on()) return Promise.resolve(null);
  if (!fresh && sbxInfo && Date.now() - sbxInfoAt < 60000) return Promise.resolve(sbxInfo);
  if (sbxInfoBusy && !fresh) return sbxInfoBusy;
  const p = sbxCall('status', { detail: !!detail }).then(j => { sbxInfo = j; sbxInfoAt = Date.now(); heard(''); return j; }, err => { heard(err && err.status === 503 ? 'none' : 'down'); return null; })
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
