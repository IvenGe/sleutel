// Where things are kept in this browser. Each signed-in account gets its own storage; without an account the
// old names are used.

// The address of the account this browser holds the data of ('' without one). It only changes with a reload.
export const ACCT = (() => { try { return localStorage.getItem('sleutel.account') || ''; } catch { return ''; } })();
export const LSK = n => ACCT ? `sleutel.u.${ACCT}.${n}` : `sleutel.${n}`;
export const LS_SET = LSK('settings.v1'), LS_CHATS = LSK('chats.v1'), LS_PROJ = LSK('projects.v1'), LS_SYNC = LSK('sync.v1');
// The database with the text of the project files (features/kb.js): one per account as well, and one without.
export const kbBase = (acct = ACCT) => 'sleutel-kb-' + (acct || 'local');
export const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
