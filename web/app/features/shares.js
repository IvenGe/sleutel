// Shared links: a read-only copy of a chat that anyone with the link can open.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelName } from '../chat/models.js';
import { copyText } from '../files/save.js';
import { stripMemory } from './memory.js';
import { openSettingsAt, refreshTab } from '../ui/settings-pages.js';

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
export async function unshare(list) {
  for (const x of list) {
    // A link the server no longer has (404) was taken back already, by a delete of its chat on another device: that is done too.
    try { await SYNC.api('DELETE', '/share/' + x.id, {}); } catch (e) { if (e.message !== 'HTTP 404') { toast('The server could not be reached.'); return; } }
    shares = shares.filter(y => y.id !== x.id);
  }
  toast('Sharing stopped. The link no longer works.');
}
// For the menu of a chat in the list (a list that main.js gives to ui/sidebar.js): share the chat with a link, and
// stop sharing it once it has one. A private chat is never shared.
export const shareEntries = c => [...(c.private ? [] : [{ label: 'Share link', icon: I.share, run: () => shareChat(c) }]),
  ...(!c.private && sharesOf(c.id).length ? [{ label: 'Stop sharing', icon: I.x, run: () => unshare(sharesOf(c.id)) }] : [])];
export function openShares() { openSettingsAt(sharesSettings.box); }
// What this feature has in Settings (Data controls › Shared links): a box filled by fillShares every time its page is shown.
export const sharesSettings = { box: 'setShares', fill: fillShares };
export async function fillShares(body) {
  body.textContent = '';
  if (!SYNC.on()) { const p = el('p', 'pn-note'); p.textContent = 'Sharing needs the Sleutel server: open Sleutel through its own web address.'; body.appendChild(p); return; }
  await loadShares(); body.textContent = '';
  const p = el('p', 'pn-note'); p.textContent = shares.length ? 'Anyone with one of these links can read that chat. Stop sharing to make a link stop working.' : 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).'; body.appendChild(p);
  shares.slice().reverse().forEach(x => {
    const row = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), acts = el('div', 'pn-acts');
    b.textContent = x.title || 'Chat'; s.textContent = `${new Date(x.at).toLocaleDateString()} · ${shareUrl(x)}`; main.append(b, s);
    acts.append(pbtn('Copy link', () => { copyText(shareUrl(x), null); toast('Link copied'); }), pbtn('Stop sharing', async () => { await unshare([x]); refreshTab(); }, 'btn btn-danger'));
    row.append(main, acts); body.appendChild(row);
  });
}
