// The conversation on screen: the messages of the open chat, its title, the jump to the latest message, and
// branching a chat. One message is drawn by ui/message.js.
import { I } from '../core/icons.js';
import { $, isSmall, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { current, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { branchOf } from '../chat/versions.js';
import { toast } from './toast.js';
import { messageEl } from './message.js';
import { openChat } from './navigation.js';
import { autosize } from './composer.js';
import { openChatMenu } from './sidebar.js';

// The title above the conversation opens the menu of the open chat, the same menu as its ⋯ in the list. It is wired
// once, when this module loads (the page is there by then); paintTop only says what it shows and whether it opens.
const titleBtn = $('topTitleBtn');
titleBtn.insertAdjacentHTML('beforeend', I.chev);
titleBtn.addEventListener('click', () => { const c = current(); if (c && !c.private) openChatMenu(c, titleBtn); });
// The title of the open chat, above the conversation and in the tab. On the start screen and in a private chat (which
// is not kept, so it has no menu) it is plain text. A chat archived or deleted from its title takes the title with it
// while the title has the focus: the focus goes to the message box, as when a dialog closes (on a phone nowhere, so
// that its keyboard stays down), and not to the top of the page.
export function paintTop() {
  const c = current(), pr = c && projectById(c.projectId), had = document.activeElement === titleBtn;
  $('topTitle').textContent = c ? (pr ? pr.name + ' / ' : '') + c.title : '';
  document.title = !c ? 'Sleutel' : c.private ? 'Private chat – Sleutel' : `${c.title} – Sleutel`;
  titleBtn.disabled = !c || !!c.private;
  if (had && (titleBtn.disabled || !titleBtn.getClientRects().length)) { titleBtn.blur(); if (!isSmall()) $('input').focus(); }
}
export function renderThread() {
  const c = current(), main = $('main'), th = $('thread'), edit = editOpen(th, c);
  main.classList.toggle('is-home', !c || !c.messages.length);
  th.textContent = ''; th.dataset.chat = c ? c.id : '';
  if (c) c.messages.forEach((m, i) => th.appendChild(messageEl(c, m, i)));
  if (edit) edit.putBack();
  // Busy while the reply of this chat is being written (chat/send.js, features/plan.js), and not while another chat is shown.
  th.setAttribute('aria-busy', String(!!c && !!app.streaming && app.streaming.chatId === c.id));
  paintTop();
}
// The box in which a question is edited (ui/versions.js) stands in the place of that question. The thread is drawn
// anew for every change, also for news from the server about this very chat (the echo of what this device sent, which
// comes as a new copy of the chat): the box stays where it was, with what was typed in it, the cursor, and the place on
// the screen. It goes with the chat it was opened in, and when its question is gone.
function editOpen(th, c) {
  const box = th.querySelector(':scope > .edit-box'), ta = box && box.querySelector('textarea');
  if (!ta || !c || th.dataset.chat !== c.id) return null;
  const i = [...th.children].indexOf(box), had = document.activeElement === ta, scroll = $('scroll'), top = scroll.scrollTop;
  const sel = [ta.selectionStart, ta.selectionEnd, ta.selectionDirection], inner = ta.scrollTop;
  return {
    putBack() {
      const at = th.children[i];
      if (!at || !c.messages[i] || c.messages[i].role !== 'user') return;
      at.replaceWith(box); ta.scrollTop = inner; scroll.scrollTop = top;
      if (had) { ta.focus({ preventScroll: true }); ta.setSelectionRange(...sel); }
    },
  };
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
