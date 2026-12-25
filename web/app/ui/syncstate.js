// How sync is doing, in words, next to the e-mail address on the Account page of Settings, with the chats behind its
// numbers under it; and what sync asks the person or tells them: the deletes of an older page, and a chat that stayed or
// came back.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { emit, on } from '../core/events.js';
import { saveChats } from '../core/save.js';
import { filesGoWith } from '../core/stored.js';
import { SYNC } from '../core/sync.js';
import { statusOf } from '../core/sync-status.js';
import { confirmDialog, toast } from './toast.js';
import { renderAll } from './navigation.js';

// The line says what core/sync-status.js makes of what the engine knows (SYNC.status()): "Everything is on the server"
// only when it is so (H8), and otherwise what is not, with how many. It is drawn when sync's state changes (main.js
// hears 'sync-state-changed') and soon after a change here ('sync-counts-changed', a few at a time). It stands out, as
// it always did, while the server cannot be reached or the session ended, and when something is wrong.
let soon = 0;
export function paintSyncState() {
  clearTimeout(soon); soon = 0;
  const st = $('syncState'); if (!st) return;
  const now = SYNC.status(), s = statusOf(now);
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
on('old-page-deleted', q => { questions.push(q); if (!asking) askNext(); });
async function askNext() {
  asking = true;
  try {
    while (questions.length) {
      const q = questions.shift(), here = q.ids.filter(id => app.chats.some(c => c.id === id));
      if (!here.length) { SYNC.answerOldDeletes(q.pids, 'keep'); continue; }       // gone from here meanwhile: nothing to ask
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
// comes back because it was changed elsewhere (by another device or an older page).
on('sync-notice', n => {
  const t = n.title ? `“${n.title}”` : 'A chat';
  if (n.code === 'kept-deleted-elsewhere') toast(`${t} was deleted on another device, but it had changes that were not on the server yet, so it was kept.`);
  else if (n.code === 'changed-after-delete') toast(`${t} was changed elsewhere after you deleted it here, so it was kept.`);
});
