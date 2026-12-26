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
export function dropPrivate() {
  const gone = app.chats.filter(c => c.private && c.id !== app.currentId);
  if (!gone.length) return;
  if (app.streaming && gone.some(c => c.id === app.streaming.chatId)) app.streaming.controller.abort();
  app.chats = app.chats.filter(c => !(c.private && c.id !== app.currentId));
  gone.forEach(c => dropChatSandboxes(c));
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
// with a request that outlives the page.
export function wirePrivateButton() {
  $('privBtn').addEventListener('click', () => { app.privateNext = !app.privateNext; renderAll(); $('input').focus(); });
  addEventListener('pagehide', () => { const c = current(); if (c && c.private) dropChatSandboxes(c, { keepalive: true }); });
}
// The / command that starts a private chat. A new chat always starts as an ordinary one, so it is made private after that.
export const privateCommand = { name: 'private', note: 'start a private chat', run: () => { newChat(); app.privateNext = true; renderAll(); } };
