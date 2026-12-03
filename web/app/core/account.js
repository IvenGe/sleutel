// The account: which e-mail address is signed in at the server, and the copy of its data that this browser keeps.
// Which address this browser holds the data of is ACCT in storage.js; it only changes with a reload of the page.
import { ACCT } from './storage.js';

// The address in the server's answer to /api/me, in lower case; '' when the answer names nobody.
export const addressIn = me => String(me && me.email || '').toLowerCase();

// Drops everything this browser keeps for one address.
function forget(email) { try { Object.keys(localStorage).filter(k => k.startsWith(`sleutel.u.${email}.`)).forEach(k => localStorage.removeItem(k)); } catch {} }

// First sign-in in this browser: what is already here becomes this account's and is uploaded.
function adopt(email) {
  ['settings.v1', 'chats.v1', 'projects.v1', 'vault.v1'].forEach(n => {
    const v = localStorage.getItem('sleutel.' + n);
    if (v != null && localStorage.getItem(`sleutel.u.${email}.${n}`) == null) localStorage.setItem(`sleutel.u.${email}.${n}`, v);
    localStorage.removeItem('sleutel.' + n);
  });
}
// Another address signed in than the one this browser holds the data of: the page starts again as that account.
export function switchAccount(email) {
  try {
    if (!ACCT) adopt(email);
    else forget(ACCT);   // someone else signed in: the previous account's copy is on the server, drop it here
    localStorage.setItem('sleutel.account', email);
  } catch {}
  location.reload();
}

// This browser forgets the account and its copy, and the session at Cloudflare Access ends.
export function forgetDevice() { forget(ACCT); try { localStorage.removeItem('sleutel.account'); } catch {} location.href = '/cdn-cgi/access/logout'; }
