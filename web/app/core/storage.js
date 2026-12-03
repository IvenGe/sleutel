// Where things are kept in this browser. Each signed-in account gets its own storage; without an account the
// old names are used.

// Each signed-in account gets its own storage in this browser; without an account the old names are used.
export const ACCT = (() => { try { return localStorage.getItem('sleutel.account') || ''; } catch { return ''; } })();
export const LSK = n => ACCT ? `sleutel.u.${ACCT}.${n}` : `sleutel.${n}`;
export const LS_SET = LSK('settings.v1'), LS_CHATS = LSK('chats.v1'), LS_PROJ = LSK('projects.v1'), LS_SYNC = LSK('sync.v1');
export const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
