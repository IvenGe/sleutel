// How sync is doing, in words, next to the e-mail address on the Account page of Settings.
import { $ } from '../core/dom.js';
import { S } from '../core/settings.js';

// s is the state core/sync.js is in, lastOk the moment sync last worked (0: not yet).
export function paintSyncState(s, lastOk) {
  const st = $('syncState'); if (!st) return;
  const t = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  st.textContent = s === 'ok' ? `Synced${t ? ' at ' + t : ''}${S.lock ? ', encrypted' : ''}` : s === 'syncing' || s === 'starting' ? 'Syncing…' : s === 'locked' ? 'Locked. Unlock to sync.'
    : s === 'offline' ? 'Offline. Changes sync when the server can be reached.' : s === 'expired' ? 'Your session ended. Reload the page to sign in again.' : '';
  st.className = 'sync-state' + (s === 'offline' || s === 'expired' ? ' bad' : '');
}
