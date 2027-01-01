// How sync is doing, in words, next to the e-mail address on the Account page of Settings, with the chats behind its
// numbers under it; and what sync asks the person or tells them: the deletes of an older page, a chat that stayed or
// came back, an older page used lately, what another account left unsent in this browser, and a sign-in that could not
// finish.
import { $, el, localDay } from '../core/dom.js';
import { app } from '../core/app.js';
import { emit, on } from '../core/events.js';
import { saveChats } from '../core/save.js';
import { filesGoWith } from '../core/stored.js';
import { SYNC } from '../core/sync.js';
import { statusOf } from '../core/sync-status.js';
import { confirmDialog, toast } from './toast.js';
import { renderAll } from './navigation.js';
import { forgetKept, keptCopy } from '../core/account.js';
import { chatForFile } from '../core/chat-file.js';
import { withoutUploads } from '../core/stored-rules.js';
import { saveFile } from '../files/save.js';
import { exportChats } from './backup.js';

// The line says what core/sync-status.js makes of what the engine knows (SYNC.status()): "Everything is on the server"
// only when it is so (H8), and otherwise what is not, with how many. It is drawn when sync's state changes (main.js
// hears 'sync-state-changed') and soon after a change here ('sync-counts-changed', a few at a time). It stands out, as
// it always did, while the server cannot be reached or the session ended, and when something is wrong.
let soon = 0;
// The clock text of the line (core/sync-status.js timeOf, which reads no clock itself): the time of day, with the weekday
// for a time of another day, such as an older page seen yesterday (kept for a day) or a last round before a night asleep.
const clockOf = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(new Date(t).toDateString() !== new Date().toDateString() ? { weekday: 'short' } : {}) });
export function paintSyncState() {
  clearTimeout(soon); soon = 0;
  const st = $('syncState'); if (!st) return;
  const now = SYNC.status(), s = statusOf({ ...now, timeOf: clockOf });
  st.textContent = s.text;
  st.className = 'sync-state' + (s.level === 'bad' || s.row === 10 || s.row === 11 ? ' bad' : '');
  st.dataset.level = s.level;
  const d = detailOf(st);
  if (d) { d.textContent = s.detail.join(' '); d.hidden = !s.detail.length; }
  askButton(d, now.lock);
}
// While a question of the lock waits that the person put off (Not now), the line keeps a button that asks it again
// (core/sync.js askAgain): the passphrase of the account, or the choice of turning encryption on for it or off here.
// Locked, the unlock dialog asks it itself.
const ASK_LABEL = { 'ASK-ON': 'Enter the passphrase', 'ASK-CHANGED': 'Enter the new passphrase', 'ASK-ON-OR-OFF': 'Choose' };
function askButton(d, lock) {
  if (!d) return;
  let b = $('syncAsk');
  const label = !SYNC.paused() && ASK_LABEL[lock];
  if (!label) { if (b) b.hidden = true; return; }
  if (!b) {
    const line = el('p', 'set-row-desc'); line.id = 'syncAskLine';
    b = el('button', 'btn btn-small'); b.id = 'syncAsk'; b.type = 'button';
    b.addEventListener('click', () => SYNC.askAgain());
    line.append(b); d.after(line);
  }
  b.textContent = label; b.hidden = false;
}
on('sync-counts-changed', () => { if (!soon) soon = setTimeout(paintSyncState, 250); });
// Sleutel locks, or a question of the lock is asked: the unlock dialog opens and empties what Settings showed of the secrets
// (ui/settings.js emptyKeyFields tells 'keys-emptied'). The line is drawn anew at once: locked, it says so, and the chats
// it named while unlocked go from the page with the rest of what was open.
on('keys-emptied', paintSyncState);
// The detail goes under the line, as a second line of the row's description (ui/events.js accountRows makes the row).
function detailOf(st) {
  const line = st.closest('.set-row-desc');
  if (!line) return null;
  let d = $('syncDetail');
  if (!d) { d = el('p', 'set-row-desc'); d.id = 'syncDetail'; d.hidden = true; line.after(d); }
  return d;
}

// The titles of a few chats, as one line: “A”, “B” and 3 more.
function titles(list) {
  const named = list.slice(0, 3).map(t => `“${t || 'Untitled chat'}”`), more = list.length - named.length;
  if (more > 0) return `${named.join(', ')} and ${more} more`;
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0] || '';
}

// An older Sleutel page, still open on another device or tab, deleted chats that are here. Sync never carries that out
// by itself (core/sync.js): the person is asked, one question at a time. Delete them here too deletes them as Delete chat
// does (here, on the server and with their files); Keep them keeps them. A question that another one takes the place of
// is no answer: it is asked again later.
const questions = [];
let asking = false;
// A question sync asks by itself waits until the one the person has open is answered: in the one dialog of questions it
// would take that one's place, which would end as Cancel, and the person's click would then answer the other one.
export async function afterOpenQuestion() { const d = $('confirm'); while (d.open) await new Promise(r => d.addEventListener('close', r, { once: true })); }
on('old-page-deleted', q => { questions.push(q); if (!asking) askNext(); });
async function askNext() {
  asking = true;
  try {
    while (questions.length) {
      const q = questions.shift(), here = q.ids.filter(id => app.chats.some(c => c.id === id));
      if (!here.length) { SYNC.answerOldDeletes(q.pids, 'keep'); continue; }       // gone from here meanwhile: nothing to ask
      await afterOpenQuestion();
      if (!here.some(id => app.chats.some(c => c.id === id))) { SYNC.answerOldDeletes(q.pids, 'keep'); continue; }
      const n = here.length, names = titles(here.map(id => app.chats.find(c => c.id === id).title));
      const yes = await confirmDialog(n === 1 ? 'Delete this chat here too?' : 'Delete these chats here too?',
        `An older Sleutel page deleted ${n} chat${n === 1 ? '' : 's'}: ${names}. ${n === 1 ? 'It is' : 'They are'} still here and on the server.`,
        'Delete them here too', { cancel: 'Keep them' });
      // Still open: another question took this one's place, so it was not answered.
      if (!yes && $('confirm').open) { SYNC.answerOldDeletes(q.pids, null); continue; }
      if (!yes) { SYNC.answerOldDeletes(q.pids, 'keep'); continue; }
      const now = app.chats.filter(c => here.includes(c.id)), ids = now.map(c => c.id);
      if (app.streaming && ids.includes(app.streaming.chatId)) app.streaming.controller.abort();
      SYNC.deleted(ids);                        // they leave the list, and the notes say their deletes go to the server
      if (ids.includes(app.currentId)) app.currentId = null;
      SYNC.answerOldDeletes(q.pids, 'delete');
      saveChats();
      filesGoWith(now);                         // their files on the server go too, once the server has the deletes (core/stored.js)
      renderAll(); toast(n === 1 ? 'Chat deleted' : `${n} chats deleted`);
      emit('chats-deleted', ids);               // their shared links go with them (features/shares.js)
    }
  } finally { asking = false; }
}

// What sync tells about a chat: one deleted elsewhere that stays because it was changed here, one deleted here that
// comes back because it was changed elsewhere (by another device or an older page). And that an older version of the
// page was used with this account lately (SYNC-DESIGN 7.3: told once, core/sync-rules.js oldPageSeen): it syncs no
// more as it should, and a reload there brings this version.
const hhmm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
on('sync-notice', n => {
  const t = n.title ? `“${n.title}”` : 'A chat';
  if (n.code === 'kept-deleted-elsewhere') toast(`${t} was deleted on another device, but it had changes that were not on the server yet, so it was kept.`);
  else if (n.code === 'changed-after-delete') toast(`${t} was changed elsewhere after you deleted it here, so it was kept.`);
  else if (n.code === 'old-page-seen') toast(`An older version of the page was used with this account at ${hhmm(n.at)} on another device or tab. Reload it there.`);
});

// What this browser keeps of another address that is not on the server (core/sync.js tellKept, core/account.js
// keptAccounts), asked at the start, one address at a time: Download them (a file as Export chats makes it, of that
// address's chats and projects; the question comes again), Remove them, or Not now (asked again at the next start).
// acct '' is what this browser kept without an account and could not move at the first sign-in, as this account had a
// copy of it here already. An encrypted copy cannot be read without its passphrase: it is not offered to download.
const kept = [];
let keptAsking = false;
on('accounts-kept', list => { kept.push(...list); if (!keptAsking) askKept(); });
const many = (n, one, more) => (n === 1 ? `1 ${one}` : `${n} ${more}`);
function keptWords(k) {
  const it = k.n === 1 ? 'it' : 'them', offer = k.readable ? `download or remove ${it}` : `remove ${it}`;
  if (!k.acct) {
    const what = k.n === null ? 'an encrypted copy'
      : [k.chats ? many(k.chats, 'chat', 'chats') : '', k.projects ? many(k.projects, 'project', 'projects') : ''].filter(Boolean).join(' and ');
    return ['Kept without an account', `This browser also holds ${what} from before you signed in, apart from this account's. You can ${offer}.`];
  }
  const what = k.n === null ? `changes of ${k.acct} that may not be on the server`
    : `${many(k.n, 'change', 'changes')} of ${k.acct} that ${k.n === 1 ? 'is' : 'are'} not on the server`;
  return ['Changes of another account', `This browser holds ${what}. Sign in as that address to send ${it}, or ${offer}.`];
}
function downloadKept(acct) {
  const copy = keptCopy(acct);
  if (!copy) return;
  const out = copy.chats.filter(c => !c.private).map(c => chatForFile(withoutUploads(c)));
  const day = localDay(), who = acct ? acct.replace(/[^A-Za-z0-9._-]+/g, '-') : 'this-browser';
  const file = { app: 'sleutel', version: 2, exportedAt: new Date().toISOString(), projects: copy.projects, chats: out };
  saveFile(`sleutel-chats-${who}-${day}.json`, JSON.stringify(file, null, 2), 'application/json');
}
async function askKept() {
  keptAsking = true;
  try {
    while (kept.length) {
      const k = kept.shift(), [title, text] = keptWords(k);
      for (;;) {
        const one = k.n === 1, alt = k.readable ? (one ? 'Download it' : 'Download them') : '';
        await afterOpenQuestion();
        const a = await confirmDialog(title, text, one ? 'Remove it' : 'Remove them', { danger: true, alt, cancel: 'Not now' });
        if (a === 'alt') { downloadKept(k.acct); continue; }
        if (a === true) {
          await forgetKept(k.acct);
          toast(k.acct ? `What this browser kept of ${k.acct} was removed` : 'What this browser kept without an account was removed');
        }
        break;
      }
    }
  } finally { keptAsking = false; }
}

// A sign-in that could not finish (core/sync.js switchTo): the page stays as it was, syncing nothing, and says why. The
// storage refused (nothing was changed, first-signin-reload-loop): Download a backup (Export chats of what this page
// holds), Try again (the start once more), or Not now. The page reloaded by itself for this a moment ago already and did
// not get further: it does not do so again by itself (core/account.js reloadOnce), the person can.
on('sign-in-stopped', async ({ why, email, from }) => {
  if (why === 'reload') {
    const text = `Sleutel reloaded a moment ago to open the account of ${email} and did not get there. Reload the page to try again.`;
    if (await confirmDialog('Signing in could not finish', text, 'Reload', { cancel: 'Not now' })) location.reload();
    return;
  }
  for (;;) {
    const text = `Signing in${from ? ` as ${email}` : ''} could not finish: browser storage is full. What this browser holds stays as it was. `
      + 'Download a backup, or make room in Settings › Storage and try again.';
    const a = await confirmDialog('Signing in could not finish', text, 'Try again', { alt: 'Download a backup', cancel: 'Not now' });
    if (a === 'alt') { await exportChats(); continue; }
    if (a === true) SYNC.signIn();
    return;
  }
});
