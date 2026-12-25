// The chats and projects in memory: read from this browser when the page loads, and looked up by id.
import { LS_CHATS, LS_PROJ, read } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';

// How the text of a message is read is in message.js; the rest of the app finds it here as before.
export { answerOf, plainText, reasoningOf, splitThink } from './message.js';

// With encryption on there is nothing to read until the vault is unlocked.
app.chats = S.lock ? [] : read(LS_CHATS, []);
if (!Array.isArray(app.chats)) app.chats = [];
for (const c of app.chats) for (const m of c && Array.isArray(c.messages) ? c.messages : []) if (m && typeof m === 'object') delete m.pending;
app.projects = S.lock ? [] : read(LS_PROJ, []);
if (!Array.isArray(app.projects)) app.projects = [];

export const projectById = id => app.projects.find(x => x.id === id) || null;
export const current = () => app.chats.find(c => c.id === app.currentId) || null;
