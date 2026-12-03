// The chats and projects in memory, and how the text of a message is read.
import { LS_CHATS, LS_PROJ, read } from './storage.js';
import { app } from './app.js';
import { S } from './settings.js';

app.chats = S.lock ? [] : read(LS_CHATS, []);
if (!Array.isArray(app.chats)) app.chats = [];
app.chats.forEach(c => c.messages.forEach(m => { delete m.pending; }));
app.projects = S.lock ? [] : read(LS_PROJ, []);
if (!Array.isArray(app.projects)) app.projects = [];
app.privateNext = false;   // the next new chat is a private one
app.filterProject = null; app.draftProject = null;
export const projectById = id => app.projects.find(x => x.id === id) || null;
app.currentId = null;
app.pendingFiles = [];
app.streaming = null;   // { controller, chatId }
export const current = () => app.chats.find(c => c.id === app.currentId) || null;
export const splitThink = t => { const m = t.match(/^\s*<think>([\s\S]*?)(?:<\/think>\s*|$)/i); return m ? { think: m[1].trim(), text: t.slice(m[0].length) } : { think: '', text: t }; };
const rawText = m => m.content.map(b => b.text || '').join('');
export const answerOf = m => splitThink(rawText(m)).text;               // some local models write <think>…</think> into the reply itself
export const reasoningOf = m => m.reasoning || splitThink(rawText(m)).think;
export const plainText = m => m.content.filter(b => b.type === 'text' && !b.fileName).map(b => b.text).join('\n');
