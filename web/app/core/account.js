// The account: which e-mail address is signed in at the server, and the copy of its data that this browser keeps.
// Which address this browser holds the data of is ACCT in storage.js; it only changes with a reload of the page.
import { ACCT, kbBase } from './storage.js';
import { emit } from './events.js';

// The address in the server's answer to /api/me, in lower case; '' when the answer names nobody.
export const addressIn = me => String(me && me.email || '').toLowerCase();

// Deletes the text of the project files that this browser keeps for one address ('' for those kept without an account);
// features/kb.js lets go of its database when it is deleted. Waits until it is gone, or until another tab turns out to
// hold it open (it goes once that tab lets it go), and 3 seconds at most.
export function forgetFiles(email = ACCT) {
  return new Promise(done => {
    const wait = setTimeout(done, 3000), end = () => { clearTimeout(wait); done(); };
    try { const r = indexedDB.deleteDatabase(kbBase(email)); r.onsuccess = r.onerror = r.onblocked = end; } catch { end(); }
  });
}
// Drops everything this browser keeps for one address: the text of its project files, then its storage. The callers
// leave the page right after, which takes as long as the answer of the next address: what is still at work in the page
// (a chat that reads a project file) is told first, so that it writes nothing back ('leaving': features/kb.js). The files
// kept here without an account go too: once an account signed in here they were its own.
async function forget(email) {
  emit('leaving');
  await Promise.all([forgetFiles(email), forgetFiles('')]);
  try { Object.keys(localStorage).filter(k => k.startsWith(`sleutel.u.${email}.`)).forEach(k => localStorage.removeItem(k)); } catch {}
}

// First sign-in in this browser: what is already here becomes this account's and is uploaded.
function adopt(email) {
  ['settings.v1', 'chats.v1', 'projects.v1', 'vault.v1'].forEach(n => {
    const v = localStorage.getItem('sleutel.' + n);
    if (v != null && localStorage.getItem(`sleutel.u.${email}.${n}`) == null) localStorage.setItem(`sleutel.u.${email}.${n}`, v);
    localStorage.removeItem('sleutel.' + n);
  });
}
// Another address signed in than the one this browser holds the data of: the page starts again as that account.
export async function switchAccount(email) {
  try {
    if (!ACCT) adopt(email);
    else await forget(ACCT);   // someone else signed in: the previous account's copy is on the server, drop it here
    localStorage.setItem('sleutel.account', email);
  } catch {}
  location.reload();
}

// This browser forgets the account and its copy, and the session at Cloudflare Access ends.
export async function forgetDevice() { await forget(ACCT); try { localStorage.removeItem('sleutel.account'); } catch {} location.href = '/cdn-cgi/access/logout'; }
