// The state of the app that its parts share.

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
  streaming: null,                         // { controller, chatId } while a reply comes in
  asking: 0,                               // the answers on their way of features/council.js askOnce (agents, Compare, canvas, plan)
  waiting: new Set(),                      // the ids of the chats whose command waits for Run or Skip (sandbox/tool.js)
  labelFilter: undefined, showArchived: undefined, setTabNext: undefined,   // first set by the parts of the screen that use them
};
