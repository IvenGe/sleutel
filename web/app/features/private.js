// Private chats: not saved, not synced, gone when you leave them.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { paintUser } from '../ui/theme.js';
import { newChat, renderAll } from '../ui/navigation.js';
import { dropChatSandboxes } from '../sandbox/tool.js';

// A private chat lives only while it is open. Leaving it (new chat, other chat, project) removes it, and its sandboxes on
// the server go with their files once its reply was stopped (sandbox/tool.js): it leaves nothing of itself there.
// A private chat can also end without being left: Lock now and the lock when idle empty the list of chats at once, as
// the vault keeps no private chat (ui/lock.js). held: the private chats of the last drawing, so that one that went from
// the list without being left takes its reply and its sandboxes along all the same. Known by id: a copy of a chat that
// is still there is no chat that went.
let held = [];
export function dropPrivate() {
  const vanished = held.filter(c => !app.chats.some(x => x.id === c.id));
  const gone = app.chats.filter(c => c.private && c.id !== app.currentId), ended = [...vanished, ...gone];
  if (app.streaming && ended.some(c => c.id === app.streaming.chatId)) app.streaming.controller.abort();
  if (gone.length) app.chats = app.chats.filter(c => !(c.private && c.id !== app.currentId));
  held = app.chats.filter(c => c.private);
  ended.forEach(c => dropChatSandboxes(c));
}
export function paintPrivate() {
  const c = current(), inPrivate = !!(c && c.private), next = !c && app.privateNext;
  $('main').classList.toggle('is-private', inPrivate);
  $('main').classList.toggle('is-private-next', next);
  const b = $('privBtn'); b.hidden = !!c; b.classList.toggle('is-on', app.privateNext); b.setAttribute('aria-pressed', String(app.privateNext));
  b.innerHTML = I.ghost(16) + `<span>${app.privateNext ? 'Private on' : 'Private'}</span>`;
  b.title = app.privateNext ? 'Turn off: the next chat is saved as usual' : 'Start a chat that is not saved or synced';
  $('privTag').innerHTML = I.ghost(14) + '<span>Private, not saved</span>';
  if (inPrivate) document.title = 'Private chat – Sleutel';
  paintUser();
}
// The Private button of a new chat: the chat that starts next is private, or not after all. A private chat is also left
// when the page goes (closed, loaded again, another address), and then nothing would remove its sandboxes: they go
// with a request that outlives the page. It leaves at beforeunload, before the request of the next page: Sign out's page
// ends the sign-in with its answer (core/account.js forgetDevice), and a stop sent after that goes without it and is
// refused. Not when the page asked to stay (core/sync.js warnBeforeClose: the person may choose to stay). pagehide is
// for a page that goes without beforeunload (a phone closing it, or after that question); a second call sends nothing
// more (sandbox/tool.js dropChatSandboxes).
export function wirePrivateButton() {
  $('privBtn').addEventListener('click', () => { app.privateNext = !app.privateNext; renderAll(); $('input').focus(); });
  const leave = () => { const c = current(); if (c && c.private) dropChatSandboxes(c, { keepalive: true }); };
  addEventListener('beforeunload', e => { if (!e.defaultPrevented) leave(); });
  addEventListener('pagehide', leave);
}
// The / command that starts a private chat. A new chat always starts as an ordinary one, so it is made private after that.
export const privateCommand = { name: 'private', note: 'start a private chat', run: () => { newChat(); app.privateNext = true; renderAll(); } };
