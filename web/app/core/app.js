// The state of the app that its parts share.
import { emit } from './events.js';

// What the whole app works on and more than one part changes: the chats and projects in memory, which chat is
// open, what is being sent. A part that only needs to read a value reads it here too.
export const app = {
  vaultKey: null,                          // the key made from the passphrase, while the app is unlocked
  chats: undefined, projects: undefined,   // read from this browser by chats.js, or from the vault when it is unlocked
  privateNext: false,                      // the next new chat is a private one
  filterProject: null,                     // the project whose chats the sidebar shows
  draftProject: null,                      // the project picked for a chat that is not started yet
  draftComputers: null,                    // the computers switched on for it: { computers, envId } (sandbox/envs.js switchComputer)
  currentId: null,                         // the chat that is open; null for a new one
  pendingFiles: [],                        // the files attached to the message that is being written
  reading: [],                             // the files of the message box being read: { name, list, gone } (ui/attachments.js)
  streaming: null,                         // { controller, chatId, at } while a reply comes in; at: when its last piece came
  asking: 0,                               // the answers on their way of features/council.js askOnce (agents, Compare, canvas, plan)
  waiting: new Set(),                      // the ids of the chats whose command waits for Run or Skip (sandbox/tool.js)
  busy: new Set(),                         // what keeps a chat busy besides its reply (holdChat below): {id, why}, one per reason
  work: new Set(),                         // what is being done besides a reply (holdWork below): a compared answer, a Python run
  labelFilter: undefined, showArchived: undefined, setTabNext: undefined,   // first set by the parts of the screen that use them
};

// A chat is busy (SYNC-DESIGN 5.7) while a reply streams into it (app.streaming) and while one of these holds it: 'edit'
// a question of it is being edited (ui/versions.js), 'plan' its plan editor is open (features/plan.js), 'compare' a
// compared answer is on its way (features/compare.js), 'title' its title is being made (chat/send.js), 'undo' a delete
// that can still be undone changed it (features/projects.js: the chats of a deleted project; ui/message-delete.js: a chat
// one of whose messages was deleted), which also keeps it from going up until the delete is made or undone (core/sync.js
// holdsBack). What another device wrote of a busy chat waits
// (core/sync.js), so that nothing takes the place of the chat that is being worked on.
export const chatBusy = id => (!!app.streaming && app.streaming.chatId === id) || [...app.busy].some(b => b.id === id);
// Whether the reply being written (app.streaming: a reply, or a work plan being made) is one of the chat that is open. A
// reply is written in its own chat: Send, Enter and Esc stop it only there (ui/composer.js, ui/events.js, ui/shortcuts.js,
// chat/send.js submit); in another chat they leave it alone.
export const replyHere = () => !!app.streaming && app.streaming.chatId === app.currentId;
// Holds the chat with this id for one reason, and gives the function that lets it go (once; again does nothing). When the
// last reason of the chat ends, 'chat-idle' is told with its id: what waited for it is taken in then (core/sync.js). The
// end of a reply needs no word of its own: it saves the chat, which plans a round of sync anyway.
export function holdChat(id, why) {
  const hold = { id, why };
  app.busy.add(hold);
  return () => { if (app.busy.delete(hold) && !chatBusy(id)) emit('chat-idle', id); };
}
// Holds the work of the page for one thing that goes on besides a reply (features/compare.js: an answer of another model,
// features/python.js: a run in this browser), and gives the function that lets it go (once; again does nothing). Both tell
// 'work-changed': the screen of the device stays on while there is work (features/awake.js).
export function holdWork(what) {
  const hold = { what };
  app.work.add(hold); emit('work-changed');
  return () => { if (app.work.delete(hold)) emit('work-changed'); };
}
