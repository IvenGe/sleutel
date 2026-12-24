// How sync is doing, in words, next to the e-mail address on the Account page of Settings; and what sync asks the person
// or tells them: the deletes of an older page, and a chat that stayed or came back.
import { $ } from '../core/dom.js';
import { S } from '../core/settings.js';
import { app } from '../core/app.js';
import { emit, on } from '../core/events.js';
import { saveChats } from '../core/save.js';
import { filesGoWith } from '../core/stored.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { renderAll } from './navigation.js';

// s is the state core/sync.js is in, lastOk the moment sync last worked (0: not yet).
export function paintSyncState(s, lastOk) {
  const st = $('syncState'); if (!st) return;
  const t = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  st.textContent = s === 'ok' ? `Synced${t ? ' at ' + t : ''}${S.lock ? ', encrypted' : ''}` : s === 'syncing' || s === 'starting' ? 'Syncing…' : s === 'locked' ? 'Locked. Unlock to sync.'
    : s === 'offline' ? 'Offline. Changes sync when the server can be reached.' : s === 'expired' ? 'Your session ended. Reload the page to sign in again.' : '';
  st.className = 'sync-state' + (s === 'offline' || s === 'expired' ? ' bad' : '');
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
