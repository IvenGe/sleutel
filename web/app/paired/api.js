// The page's calls about the paired devices of its account (/api/paired/*, signed in as every route), their list kept
// for 30 seconds, and two things the server says for everyone: the release of the Sleutel client its checkout names,
// and what its updater did last. The page never speaks the client protocol: it only reads the version that a client
// reads too (GET /api/client/version, which needs no signature).
import { SYNC } from '../core/sync.js';

const LIST_MS = 30e3;
const failed = status => Object.assign(new Error('The server could not be reached.'), { status });
// A write the server's disk refused (api/lib/http.js answers it 507 { error: 'disk' }, a word for the page, not for people).
const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';

// A route of the page. Gives the answer, or throws with the server's own words (they are written for people: 'You made
// 10 pairing codes in the last hour…') and the status; a sign-in that ran out counts as a failure like any other here.
// A full disk has words of the page's own. The server's own text goes along as said, and an answer that is no JSON (a
// page of nginx or Cloudflare) is a page, as core/server.js api() has them, for serverWords to read.
export async function pairedCall(route, body = {}) {
  let res;
  try {
    res = await fetch('/api/paired/' + route, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify(body) });
  } catch { throw failed(0); }
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || typeof j !== 'object') {
    const said = j && typeof j === 'object' && typeof j.error === 'string' ? { said: j.error } : j ? {} : { page: true };
    throw Object.assign(failed(res.status), said, res.status === 507 ? { message: NO_ROOM } : said.said ? { message: said.said } : {});
  }
  return j;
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
  const p = fetch('/api/paired', { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' })
    .then(async r => { const j = r.ok ? await r.json() : null; if (!j || typeof j !== 'object') throw failed(r.status); return j; })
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
