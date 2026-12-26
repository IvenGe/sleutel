// What the page knows of the paired devices of its account, for every part that shows them: whether this server names a
// release of the Sleutel client (until it does, nothing of paired devices shows and nothing asks for them, design 1.2),
// and the devices as the server last listed them (paired/api.js keeps the list).
import { SYNC } from '../core/sync.js';
import { clientVersion, listNow } from './api.js';

// The release this server names: '0.4.0', '' while it names none, null while that is not known yet. A server does not
// name another one while this page runs (an update of the server brings a new page), so the answer is kept; no answer
// is not, and a part that asks a minute later asks again (Settings draws its pages again often: after every sync).
const AGAIN_MS = 60e3;
let release = null, asking = null, failedAt = 0;
export const releaseNow = () => release;
export function learnRelease() {
  if (release !== null) return Promise.resolve(release);
  if (!SYNC.on() || Date.now() - failedAt < AGAIN_MS) return Promise.resolve(null);
  if (!asking) {
    asking = clientVersion().then(v => {
      if (v === null) failedAt = Date.now(); else if (release === null) release = v === 'none' ? '' : v;
      return release;
    }).finally(() => { asking = null; });
  }
  return asking;
}

// The devices as last listed (null before the first list), one by its id, and whether Pause all paired devices is on.
export const devicesNow = () => (listNow() ? listNow().devices : null);
export const deviceById = id => (devicesNow() || []).find(d => d.id === id) || null;
export const pausedAllNow = () => !!(listNow() && listNow().pausedAll);
