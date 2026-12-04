// The name of a new chat: once its first answer is there, a small model of the same service names the conversation.
import { PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { emit } from '../core/events.js';
import { modelList } from './models.js';
import { ask } from './api.js';

const NAMER = 'You name conversations. Reply with a title of 2 to 6 words in the same language as the user message. No quotes, no final punctuation, nothing else.';

// A step after the reply (chat/turn.js): a chat without a name that got an answer is named. Nobody waits for it.
export function nameChat(turn) {
  const { chat, msg } = turn;
  if (!chat.titled && !msg.error && answerOf(msg) && app.chats.includes(chat)) nameNow(turn);
}
async function nameNow({ chat, hide, reveal }) {
  chat.titled = true;
  if (!S.autoTitle) { saveChats(); return; }
  try {
    const last = chat.messages[chat.messages.length - 1], p = last.provider || S.provider, P = PROVIDERS[p];
    if (!ready(p)) return;
    const small = (modelList(p).find(m => P.small.test(m.id)) || { id: last.model }).id;
    const first = hide(plainText(chat.messages[0]), p).slice(0, 1200) || 'A conversation about attached files';
    const reply = hide(answerOf(last), p).slice(0, 600);
    const question = `User message:\n${first}\n\nStart of the reply:\n${reply}\n\nTitle:`;
    const { text } = await ask(p, { model: small, system: NAMER, text: question, room: 30, quick: true, quiet: true });
    const t = text.trim().replace(/^["'“”]+|["'“”.]+$/g, '').split('\n')[0].slice(0, 70);
    if (t && app.chats.includes(chat)) { chat.title = reveal(t); saveChats(); emit('chat-named', chat); }
  } catch {} finally { saveChats(); }
}
