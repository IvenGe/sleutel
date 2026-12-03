// The state of the app that its parts share.

// What the whole app works on and more than one part changes: the chats and projects in memory, which chat is
// open, what is being sent. A part that only needs to read a value reads it here too.
export const app = { vaultKey: undefined, chats: undefined, projects: undefined, privateNext: undefined, filterProject: undefined, draftProject: undefined, currentId: undefined, pendingFiles: undefined, streaming: undefined, proseCtx: undefined, labelFilter: undefined, showArchived: undefined, setTabNext: undefined };
