// Shared links: a read-only copy of a chat that anyone with the link can open.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { sectionHead, settingList } from '../ui/controls.js';
import { modelName } from '../chat/models.js';
import { copyText } from '../files/save.js';
import { stripMemory } from './memory.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';

export let shares = [];
export const sharesOf = id => shares.filter(x => x.chatId === id);
async function loadShares() { if (!SYNC.on()) return; try { shares = (await SYNC.api('GET', '/shares')).shares || []; } catch {} }
setTimeout(loadShares, 4000);
const shareUrl = x => location.origin + '/share/' + x.id;
export async function shareChat(c) {
  if (!SYNC.on()) { toast('Sharing needs the Sleutel server: open Sleutel through its own web address.'); return; }
  if (!(await confirmDialog('Share this chat?', `Anyone with the link can read a copy of this chat as it is now (file names, no file contents)${S.lock ? '. The copy is not encrypted' : ''}${maskOnAny(c) ? '. The copy shows the real names, not the masked ones' : ''}. You can stop sharing at any time.`, 'Create link'))) return;
  const snap = { id: c.id, title: c.title, messages: c.messages.filter(m => !m.pending).map(m => m.role === 'user'
    ? { role: 'user', text: plainText(m), files: (m.content || []).filter(b => b.fileName).map(b => b.fileName) }
    : { role: 'assistant', text: stripMemory(answerOf(m)), model: modelName(m.provider || 'anthropic', m.model) }).filter(m => m.text || (m.files && m.files.length)) };
  try { const j = await SYNC.api('POST', '/share', { chat: snap }); shares.push({ id: j.id, title: c.title, chatId: c.id, at: Date.now() }); await copyText(location.origin + j.url, null); toast('Link copied. Anyone with it can read this chat.'); }
  catch (e) {
    // The server refuses a chat that another device deleted (409): trying again would not help. The news of the delete is fetched at once.
    if (e.message === 'HTTP 409') { toast('This chat was deleted on another device, so it cannot be shared.'); SYNC.pull(); return; }
    toast('The link could not be made. Try again.');
  }
}
// The / command that shares the open chat. A private chat is never shared.
export const shareCommand = { name: 'share', note: 'share this chat with a link', run: ({ chat }) => { if (chat && !chat.private) shareChat(chat); else toast('Open a saved chat first'); } };
const maskOnAny = c => !!(c.maskMap && Object.keys(c.maskMap).length);
// Says whether every link stopped working: false when the server could not be reached.
export async function unshare(list) {
  for (const x of list) {
    // A link the server no longer has (404) was taken back already, by a delete of its chat on another device: that is done too.
    try { await SYNC.api('DELETE', '/share/' + x.id, {}); } catch (e) { if (e.message !== 'HTTP 404') { toast('The server could not be reached.'); return false; } }
    shares = shares.filter(y => y.id !== x.id);
  }
  toast('Sharing stopped. The link no longer works.');
  return true;
}
// Stopping is asked first, from the menu of the chat and from Settings alike: whoever has the link loses it at once.
async function stopSharing(title, list) {
  const text = list.length > 1 ? `Its ${list.length} links stop working. The chat stays.` : 'The link stops working. The chat stays.';
  return (await confirmDialog(`Stop sharing “${title || 'Chat'}”?`, text, 'Stop sharing')) && unshare(list);
}
// For the menu of a chat in the list (a list that main.js gives to ui/sidebar.js): share the chat with a link, and
// stop sharing it once it has one. A private chat is never shared.
export const shareEntries = c => [...(c.private ? [] : [{ label: 'Share link', icon: I.share, run: () => shareChat(c) }]),
  ...(!c.private && sharesOf(c.id).length ? [{ label: 'Stop sharing', icon: I.x, run: () => stopSharing(c.title, sharesOf(c.id)) }] : [])];
export function openShares() { openSettingsAt(sharesSettings.box); }
// What this feature has in Settings (Data controls › Shared links): a box filled by fillShares every time its page is shown.
export const sharesSettings = { box: 'setShares', fill: fillShares };
// The day a link was made, as '3 March' (with the year when it is not this year).
export const dayOf = t => { const d = new Date(t); return d.toLocaleDateString([], { day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }); };
// A link opens the public page in a tab of its own, to see what others see.
function detailOf(x) {
  const s = el('span'), a = el('a'); a.href = shareUrl(x); a.target = '_blank'; a.rel = 'noopener'; a.textContent = shareUrl(x);
  s.append(`shared on ${dayOf(x.at)} · `, a);
  return s;
}
// After Stop sharing its row is gone: the focus goes to the row that took its place, or to the heading of the section.
function focusAfter(box) {
  const to = box.querySelector('.pn-row .btn') || document.getElementById('ss-setShares');
  if (!to) return;
  if (!to.matches('button')) to.tabIndex = -1;
  to.focus();
}
// The list waits for the server's list of links, so that a link made on another device is in it too. Meanwhile the
// list that was drawn last stays.
export async function fillShares(box) {
  if (SYNC.on()) await loadShares();
  box.textContent = '';
  sectionHead(box, { count: SYNC.on() && shares.length ? shares.length : null });
  if (!SYNC.on()) { box.appendChild(settingList({ id: 'setShares', empty: 'Sharing needs the Sleutel server: open Sleutel through its own web address.' })); return; }
  if (shares.length) { const p = el('p', 'data-note'); p.textContent = 'Anyone with one of these links can read that chat.'; box.appendChild(p); }
  const rows = shares.slice().reverse().map(x => ({ key: x.id, name: x.title || 'Chat', detail: detailOf(x), actions: [
    { label: 'Copy link', run: () => { copyText(shareUrl(x), null); toast('Link copied'); } },
    { label: 'Stop sharing', danger: true, run: async () => { if (await stopSharing(x.title, [x])) { await refreshPart(sharesSettings.box); focusAfter(box); } } },
  ] }));
  box.appendChild(settingList({ id: 'setShares', columns: ['Chat'], rows, search: 'Search shared links',
    empty: 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).' }));
}
