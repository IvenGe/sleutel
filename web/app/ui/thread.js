// The conversation on screen: the messages of the open chat, its title, the jump to the latest message, and
// branching a chat. One message is drawn by ui/message.js.
import { $, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { current, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { branchOf } from '../chat/versions.js';
import { toast } from './toast.js';
import { messageEl } from './message.js';
import { openChat } from './navigation.js';
import { autosize } from './composer.js';

export function paintTop() { const c = current(), pr = c && projectById(c.projectId); $('topTitle').textContent = c ? (pr ? pr.name + ' / ' : '') + c.title : ''; document.title = c ? `${c.title} – Sleutel` : 'Sleutel'; }
export function renderThread() {
  const c = current(), main = $('main'), th = $('thread');
  main.classList.toggle('is-home', !c || !c.messages.length);
  th.textContent = '';
  if (c) c.messages.forEach((m, i) => th.appendChild(messageEl(c, m, i)));
  paintTop();
}
export const nearBottom = () => { const s = $('scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; };
export const toBottom = () => { const s = $('scroll'); s.scrollTop = s.scrollHeight; paintJump(); };
// Floating "jump to latest" button: shown when you have scrolled up in a chat.
export function paintJump() {
  const c = current(), b = $('jumpDown'); if (!b) return;
  b.hidden = !c || !c.messages.length || nearBottom();
  if (!b.hidden) { const cw = document.querySelector('.composer-wrap'); b.style.setProperty('--jump-bottom', ((cw ? cw.offsetHeight : 130) + 14) + 'px'); }
}
/* ---- branch a chat: a new chat with the messages up to and including index i ---- */
export function branchChat(chat, i, draft) {
  if (app.streaming && app.streaming.chatId === chat.id) { toast('Wait until the reply is finished'); return; }
  const nc = branchOf(chat, i, uid(), Date.now());
  app.chats.push(nc); saveChats(); openChat(nc.id);
  if (draft) { const inp = $('input'); inp.value = draft; autosize(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  toast(draft ? 'Branched. Edit your message and send it' : 'Branched into a new chat');
}
// The / command that branches the open chat after its last message.
export const branchCommand = { name: 'branch', note: 'copy this chat into a new one and continue there', run: ({ chat }) => { if (chat && chat.messages.length) branchChat(chat, chat.messages.length - 1); else toast('Start a chat first'); } };
