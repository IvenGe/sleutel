// The account: which e-mail address is signed in at the server, and the copy of its data that this browser keeps.
// Which address this browser holds the data of is ACCT in storage.js; it only changes with a reload of the page.
import { ACCT, kbBase } from './storage.js';
import { emit } from './events.js';

// The address in the server's answer to /api/me, in lower case; '' when the answer names nobody.
export const addressIn = me => String(me && me.email || '').toLowerCase();

// Where this browser keeps a part of the data of one address ('' for what it keeps without an account), as storage.js
// names it for the address it holds the data of.
const keyOf = (acct, n) => (acct ? `sleutel.u.${acct}.${n}` : `sleutel.${n}`);
// The parts that move to the account at the first sign-in, in this order (5.12 p1FirstSignIn). The drafts of the message
// box (ui/drafts.js) go last and always, readable or sealed under any lock: drafts.js seals a readable one at the next
// unlock and replaces one it cannot open at its next write, and none stays under the name without an account, to come
// back in the box after a sign-out.
const NAMES = ['settings.v1', 'chats.v1', 'projects.v1', 'vault.v1', 'drafts.v1'];
// What an address that another one took the place of in this browser still had to send: {n, at} (n: how many changes,
// or null when they could not be counted, as with encryption on). Its other keys stay as they were.
const KEPT = 'kept.v1';
// Every key of a storage (the browser's, or a stand-in with the same calls).
const keysIn = ls => { const out = []; try { for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k != null) out.push(k); } } catch {} return out; };
const parsed = (ls, k) => { try { const v = ls.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } };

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
  try { keysIn(localStorage).filter(k => k.startsWith(`sleutel.u.${email}.`)).forEach(k => localStorage.removeItem(k)); } catch {}
}

// First sign-in in this browser (5.12 p1FirstSignIn): what is already here becomes this account's, and is uploaded. Each
// part is moved, not copied: the copy that is here is taken out first and put under the account's name, so that both
// never have to fit at once (first-signin-reload-loop: a copy of 3 MB of chats next to the original did not fit, the
// error was swallowed and the page reloaded without end). When the storage refuses, what was taken out goes back, the
// parts moved before it go back too, and this browser holds what it held before the sign-in. A part of which the
// account already has a copy here is left as it is, and so is that copy: nothing is put over the other, and the copy
// kept without an account is offered later (keptAccounts: Download or Remove). So is a part the account could not read:
// the settings the account goes on with say whether it is encrypted, and an encrypted one reads its chats and projects
// only from its vault (core/chats.js), so readable chats would be dropped there, and a vault sealed under another lock,
// or under none, could not be opened. sleutel.account is written only when every part was moved or left. Gives
// {ok: true, moved, held}, or {ok: false, why: 'full'} with nothing changed.
const lockIn = v => { try { const s = JSON.parse(v); return s && s.lock && typeof s.lock.salt === 'string' ? s.lock.salt : ''; } catch { return ''; } };
export function firstSignIn(email, ls = localStorage) {
  const moved = [], held = [];
  // The lock of the settings the account goes on with (its own, when this browser has them already), and that of the
  // settings kept here without an account (when they are gone, an earlier sign-in moved them: the account's are those).
  const here = ls.getItem(keyOf('', 'settings.v1')), theirs = ls.getItem(keyOf(email, 'settings.v1'));
  const lock = lockIn(theirs != null ? theirs : here), lockHere = here != null ? lockIn(here) : lock;
  const usable = n => n === 'settings.v1' || n === 'drafts.v1' || (n === 'vault.v1' ? !!lock && lock === lockHere : !lock);
  // A part moved here goes back to the name it had, the account's copy out first, so that it fits.
  const back = n => {
    const to = keyOf(email, n), v = ls.getItem(to);
    if (v == null) return;
    ls.removeItem(to);
    try { ls.setItem(keyOf('', n), v); } catch { try { ls.setItem(to, v); } catch {} }
  };
  const undo = () => { for (const n of moved.reverse()) { try { back(n); } catch {} } };
  for (const n of NAMES) {
    const from = keyOf('', n), to = keyOf(email, n);
    let v;
    try { v = ls.getItem(from); } catch { v = null; }
    if (v == null) continue;
    if (ls.getItem(to) != null || !usable(n)) { held.push(n); continue; }
    ls.removeItem(from);
    try { ls.setItem(to, v); moved.push(n); }
    catch {
      try { ls.setItem(from, v); } catch {}     // it fits: its room was just freed
      undo();
      return { ok: false, why: 'full' };
    }
  }
  try { ls.setItem('sleutel.account', email); }
  catch { undo(); return { ok: false, why: 'full' }; }
  return { ok: true, moved, held };
}

// The page reloads by itself once an account has taken the place of another in this browser. A reload that brought the
// page no further (it still has to switch: the address it holds the data of did not change) is not done a second time
// within a minute (first-signin-reload-loop): sessionStorage['sleutel.reloads'] holds when the page last reloaded by
// itself, and a start that needs no switch clears it (settled). Gives whether the page reloads.
const RELOADS = 'sleutel.reloads';
const session = () => { try { return sessionStorage; } catch { return null; } };
export function reloadOnce({ ss = session(), now = Date.now(), reload = () => location.reload() } = {}) {
  let last = [];
  try { const v = JSON.parse(ss.getItem(RELOADS) || '[]'); if (Array.isArray(v)) last = v; } catch {}
  if (last.some(t => Number.isFinite(t) && t <= now && now - t < 60000)) return false;
  try { ss.setItem(RELOADS, JSON.stringify([now])); } catch {}
  reload();
  return true;
}
export function settled(ss = session()) { try { ss.removeItem(RELOADS); } catch {} }

// Another address signed in than the one this browser holds the data of: the page starts again as that account. Without
// an account here before, what is here becomes the new account's (firstSignIn). After another account, its copy is
// dropped when everything of it is on the server (keep false: as today, for privacy); with something unsent (keep, with
// n changes: core/sync-rules.js switchPlan) its keys stay untouched, and the new account's page offers to send, download
// or remove them (keptAccounts). Gives {reloading: true}, or {stopped: why} when the page stays as it is: 'full' (the
// storage refused, nothing was changed), 'reload' (it reloaded by itself a moment ago already).
export async function switchAccount(email, { keep = false, n = null } = {}, ls = localStorage) {
  if (!ACCT) {
    const r = firstSignIn(email, ls);
    if (!r.ok) return { stopped: r.why };
  } else {
    try {
      if (keep) ls.setItem(keyOf(ACCT, KEPT), JSON.stringify({ n: Number.isFinite(n) && n > 0 ? n : null, at: Date.now() }));
      else await forget(ACCT);   // someone else signed in: the previous account's copy is on the server, drop it here
      ls.setItem('sleutel.account', email);
    } catch { return { stopped: 'full' }; }
  }
  return reloadOnce() ? { reloading: true } : { stopped: 'reload' };
}

// What this browser keeps of other addresses than the one it holds the data of now: for each, {acct, n, readable}. acct
// '' is what it kept without an account and could not move at the first sign-in, as this account had a copy of that part
// here already (firstSignIn's held): only chats and projects that this account's copy lacks count, and an encrypted copy.
// n is how many changes are not on the server (for '': how many chats and projects, also given apart), or null when
// that is not known;
// readable: its chats can be downloaded (keptCopy), which an encrypted copy cannot without its passphrase. The address
// that signed in has no entry: its own page sends what waits (and its mark goes: settled).
export function keptAccounts(ls = localStorage, acct = ACCT) {
  const out = [];
  for (const k of keysIn(ls)) {
    const m = /^sleutel\.u\.(.+)\.kept\.v1$/.exec(k);
    if (!m || m[1] === acct) continue;
    const rec = parsed(ls, k), n = rec && Number.isFinite(rec.n) && rec.n > 0 ? rec.n : null;
    out.push({ acct: m[1], n, readable: ls.getItem(keyOf(m[1], 'vault.v1')) == null });
  }
  if (acct) {
    const sealed = ls.getItem(keyOf('', 'vault.v1')) != null;
    const ids = n => { const v = parsed(ls, keyOf(acct, n)); return new Set(Array.isArray(v) ? v.map(x => x && x.id) : []); };
    const apart = n => {
      const v = parsed(ls, keyOf('', n)), have = ids(n);
      return Array.isArray(v) ? v.filter(x => x && !have.has(x.id)).length : 0;
    };
    const chats = apart('chats.v1'), projects = apart('projects.v1');
    if (sealed || chats + projects) out.push({ acct: '', n: sealed ? null : chats + projects, chats, projects, readable: !sealed });
  }
  return out;
}
// The chats and projects this browser keeps of another address (or without an account: ''), as they are stored, or null
// when they are encrypted.
export function keptCopy(acct, ls = localStorage) {
  if (ls.getItem(keyOf(acct, 'vault.v1')) != null) return null;
  const list = n => { const v = parsed(ls, keyOf(acct, n)); return Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []; };
  const chats = list('chats.v1');
  // Kept without an account beside this account's copy: only the chats this account lacks (keptAccounts).
  const have = !acct && ACCT ? new Set((parsed(ls, keyOf(ACCT, 'chats.v1')) || []).map(x => x && x.id)) : new Set();
  return { chats: chats.filter(c => !have.has(c.id)), projects: list('projects.v1') };
}
// The person removes what this browser keeps of another address (or without an account: ''): its keys and the text of
// its project files. The account that is open is not touched.
export async function forgetKept(acct, ls = localStorage) {
  if (acct === ACCT) return;
  await forgetFiles(acct);
  const gone = acct ? keysIn(ls).filter(k => k.startsWith(`sleutel.u.${acct}.`)) : [...NAMES, KEPT].map(n => keyOf('', n));
  for (const k of gone) { try { ls.removeItem(k); } catch {} }
}
// The account that is open has nothing of its own kept aside any more: its page sends what waits.
export function ownMarkGone(ls = localStorage) { if (ACCT) { try { ls.removeItem(keyOf(ACCT, KEPT)); } catch {} } }

// This browser forgets the account and its copy, and the session at Cloudflare Access ends.
export async function forgetDevice() { await forget(ACCT); try { localStorage.removeItem('sleutel.account'); } catch {} location.href = '/cdn-cgi/access/logout'; }
