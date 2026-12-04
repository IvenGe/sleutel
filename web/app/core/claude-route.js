// How this page reaches Claude, found out once per page load instead of assumed: with a key of one's own at Anthropic
// itself; without one through this site, by a hand-made /anthropic/ block of nginx or else by the API's own road, when
// the site has one of the two; when it has neither, Claude needs a key like every other service.
import { PROVIDERS } from './providers.js';
import { emit } from './events.js';

// The roads of a site, in the order they are tried. A server that has the hand-made block keeps using it, as before.
export const SITE_ROADS = [
  { base: '/anthropic/v1', headers: {} },                         // a location /anthropic/ that someone added to nginx by hand
  { base: '/api/anthropic/v1', headers: { 'x-sleutel': '1' } },   // the API's own (api/lib/claude-route.js); its guard wants this header on a message
];
// What the page sends as its key on a road of the site: the site puts in its own key.
export const INCLUDED = 'included';

// What a road says when it is asked for its list of models: 'yes' (a list, as JSON: Claude is behind it), 'no' (the
// page itself, a refusal, anything that is not a list: there is no Claude behind it), or 'unsure' (no connection, no
// answer in time, a sign-in that ran out, a failure that may pass: worth asking again later).
export async function askRoad(fetch, road, ms) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(road.base + '/models?limit=100', { headers: { ...PROVIDERS.anthropic.headers(INCLUDED), ...road.headers }, redirect: 'manual', cache: 'no-store', signal: stop.signal });
    if (res.type === 'opaqueredirect' || !res.status || [401, 403, 408, 429].includes(res.status) || res.status >= 500) return 'unsure';
    if (!res.ok || !/json/i.test(res.headers.get('content-type') || '')) return 'no';
    let body;
    try { body = await res.json(); } catch (e) { return e.name === 'SyntaxError' ? 'no' : 'unsure'; }   // not JSON after all, or the connection broke
    return body && Array.isArray(body.data) ? 'yes' : 'no';
  } catch { return 'unsure'; } finally { clearTimeout(timer); }
}

// fetch: how to ask (the browser's own; a test hands in its own). roads: those of the site, in order. ms: how long one
// road may take to answer. told(): called once it is known whether the site offers Claude.
export function createClaudeRoute({ fetch, roads = SITE_ROADS, ms = 10000, told = () => {} }) {
  let found = null, asking = null;
  const absent = new Set();                 // roads that said no; they are not asked again until the page loads anew
  const known = () => !!found || roads.every(r => absent.has(r));
  const state = () => found ? 'found' : known() ? 'none' : 'asking';
  // Asks the roads in order until one says yes. Once per page load: again only while an answer was unsure.
  function find() {
    if (known()) return Promise.resolve(state());
    if (!asking) asking = (async () => {
      for (const road of roads) {
        if (absent.has(road)) continue;
        const said = await askRoad(fetch, road, ms);
        if (said === 'yes') { found = road; break; }
        if (said === 'no') absent.add(road);
      }
      asking = null;
      if (known()) told();
      return state();
    })();
    return asking;
  }
  return {
    find,
    // 'asking' (not known yet), 'found' (the site offers Claude) or 'none' (it does not).
    get state() { return state(); },
    // Where a call with this key goes: { base, key, headers, site }. A key of one's own goes to Anthropic itself.
    // Without one: the road of the site that answered; while that is not known, the first road that did not say no
    // (where every earlier version of this page sent it); null when the site has no road to Claude.
    road(key) {
      if (key && key !== INCLUDED) return { base: PROVIDERS.anthropic.base, key, headers: {}, site: false };
      const r = found || roads.find(x => !absent.has(x));
      return r ? { base: r.base, key: INCLUDED, headers: r.headers, site: true } : null;
    },
  };
}

// The road of this page. Nothing is asked until find() is called (chat/models.js does that when the page starts).
export const claude = createClaudeRoute({ fetch: (...a) => fetch(...a), told: () => emit('claude-route-known') });
