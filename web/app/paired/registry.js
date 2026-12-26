// What the page knows of the paired devices of its account, for every part that shows them: whether this server names a
// release of the Sleutel client (until it does, nothing of paired devices shows and nothing asks for them, design 1.2),
// and the devices as the server last listed them (paired/api.js keeps the list).
import { SYNC } from '../core/sync.js';
import { app } from '../core/app.js';
import { computersOf, kindOf } from '../core/computers.js';
import { renderModes } from '../ui/modes.js';
import { clientVersion, listFresh, listNow, pairedList } from './api.js';
import { RELEASE } from './release.js';

// The release this server names: '0.4.0', '' while it names none, null while that is not known yet. The page comes from
// the same checkout as the API, and while that names none (paired/release.js) the server is not asked: nothing of
// paired devices shows, and the page sends what a page of before did. Once the checkout names one, the server is asked
// which it names (an API of an older checkout names none). A server does not name another one while this page runs (an
// update of the server brings a new page), so the answer is kept; no answer is not, and a part that asks a minute later
// asks again (Settings draws its pages again often: after every sync).
const AGAIN_MS = 60e3;
let release = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(RELEASE) ? null : '', asking = null, failedAt = 0;
export const releaseNow = () => release;
// Whether a computer of a chat is a paired device: a device key (core/computers.js kindOf), unless this server names no
// release of the client. Then it is read as the pages before paired devices read it, a computer whose environment is
// gone (refused, and switched off in + › Computer): nothing of paired devices shows and no model hears of one, also in a
// chat that holds a device key (synced from a browser of before, or imported).
export const isDeviceKey = k => kindOf(k) === 'device' && release !== '';
// Whether a chat (none: the new chat about to start) has a paired device switched on: the privacy mask then says what
// it cannot promise there (design device-control 5.2, paired/words.js MASK_DEVICE_NOTE).
export const chatHasDevice = chat => computersOf(chat || app.draftComputers).some(isDeviceKey);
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

// A device key of a chat (core/computers.js kindOf) as this page knows it: 'paired' (listed, and its jobs can be sent),
// 'cloned' (two programs answer with its key: nothing is sent), 'unpaired' (not in this account's list: unpaired here or
// in another browser, or a chat of another account), or 'unknown' while the list has not come yet. A server that names
// no release of the client lists nothing, so there every device key reads as unpaired.
export function deviceState(key) {
  const list = devicesNow();
  if (!list) return releaseNow() === '' ? 'unpaired' : 'unknown';
  const d = list.find(x => x.id === key);
  return !d ? 'unpaired' : d.state === 'cloned' ? 'cloned' : d.state === 'paired' ? 'paired' : 'unpaired';
}
// Its name: as listed, else the one it had when this page last listed it (a device unpaired meanwhile), else ''.
const NAMES = new Map();
export function deviceName(key) {
  const d = deviceById(key);
  if (d) { NAMES.set(key, d.name); return d.name; }
  return NAMES.get(key) || '';
}
// Asks for what is not known yet: the release, then the list once it is older than 30 seconds (fresh: now). When either
// comes and differs from what was there, the pills are drawn again (they name the devices). Gives the list, or null.
let loading = null;
export function ensureDevices({ fresh = false } = {}) {
  if (release !== null && (!release || (!fresh && listFresh()))) return Promise.resolve(devicesNow());
  if (loading && !fresh) return loading;
  const was = [release, listNow()];
  const p = learnRelease().then(v => (v ? pairedList(fresh).catch(() => null) : null)).then(() => {
    for (const d of devicesNow() || []) NAMES.set(d.id, d.name);
    if (was[0] !== release || was[1] !== listNow()) renderModes();
    return devicesNow();
  }).finally(() => { if (loading === p) loading = null; });
  return loading = p;
}
