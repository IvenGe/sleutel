// Shared links: a read-only copy of a chat that anyone with the link can open.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { emit, on } from '../core/events.js';
import { S } from '../core/settings.js';
import { answerOf, plainText } from '../core/chats.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openEditor } from '../ui/editor.js';
import { sectionHead, settingList } from '../ui/controls.js';
import { modelName } from '../chat/models.js';
import { copyText } from '../files/save.js';
import { stripMemory } from './memory.js';
import { openSettingsAt } from '../ui/settings-pages.js';

export let shares = [];
export const sharesOf = id => shares.filter(x => x.chatId === id);
// The list changes only here, and says so: Delete all (ui/events.js) counts the links it takes along.
function keep(list) { shares = list; emit('shares-changed', list); }
// The chats deleted here. Their links went with them, also while the server has not heard of the delete yet (it hears
// with the next push, which waits a moment).
const deletedChats = new Set();
// The server's list of links, also those made on another device. A list that cannot be had leaves the last one.
export async function loadShares() { if (!SYNC.on()) return; try { keep(((await SYNC.api('GET', '/shares')).shares || []).filter(x => !deletedChats.has(x.chatId))); } catch {} }
setTimeout(loadShares, 4000);
// A deleted chat takes its links along (the server takes them back), so the question of a delete says so.
export const linksNote = id => { const n = sharesOf(id).length; return n > 1 ? `Its ${n} shared links stop working too.` : n ? 'Its shared link stops working too.' : ''; };
// Chats were deleted here (from a list in Settings, from the menu of a chat, or all at once), or on another device and
// its news has come: the server takes their links back once the delete reaches it, and the list of links follows at
// once, also where it shows in Settings (unless the focus is in it).
export function chatsDeleted(ids) {
  for (const id of ids) deletedChats.add(id);
  if (!shares.some(x => deletedChats.has(x.chatId))) return;
  keep(shares.filter(x => !deletedChats.has(x.chatId)));
  const box = document.getElementById(sharesSettings.box);
  if (box && !box.contains(document.activeElement)) drawShares(box);
}
// Delete all chats (ui/events.js), Delete of a chat (ui/chat-menu.js), and the deletes a pull brings (core/sync.js).
on('chats-deleted', chatsDeleted);
const shareUrl = x => location.origin + '/share/' + x.id;
// The copy a link shows: the chat as the page shows it now, with the file names but not their contents, and nothing
// else (no reasoning, steps, sources, memory blocks, or a message that is still being written).
const copyOf = c => ({ id: c.id, title: c.title, messages: c.messages.filter(m => !m.pending).map(m => m.role === 'user'
  ? { role: 'user', text: plainText(m), files: (m.content || []).filter(b => b.fileName).map(b => b.fileName) }
  : { role: 'assistant', text: stripMemory(answerOf(m)), model: modelName(m.provider || 'anthropic', m.model) }).filter(m => m.text || (m.files && m.files.length)) });
// How long a new link works, as the server takes it (api/lib/shares.js): a week unless the person picks another.
const TTLS = [['day', 'A day'], ['week', 'A week'], ['month', 'A month'], ['none', 'Until you stop sharing']];
// A chat of which this device has only the list entry yet (sync.js fetches the rest): a copy of it would be empty.
const SLIM = 'This chat is still being fetched from the Sleutel server. Try again in a moment.';
// A server that has not answered within 20 seconds counts as one that did not make the link, so that the question
// does not stay busy for good (a link it made all the same is in the list the next time it is read).
const WAIT = 20000;
export function shareChat(c) {
  if (!SYNC.on()) { toast('Sharing needs the Sleutel server: open Sleutel through its own web address.'); return; }
  if (c._slim) { toast(SLIM); return; }
  const about = `Anyone with the link can read a copy of this chat as it is now (file names, no file contents)${S.lock ? '. The copy is not encrypted' : ''}${maskOnAny(c) ? '. The copy shows the real names, not the masked ones' : ''}. You can stop sharing at any time.`;
  openEditor({ title: 'Share this chat?', size: 's', saveLabel: 'Create link', values: { ttl: 'week' },
    fields: [{ id: 'about', type: 'note', label: about }, { id: 'ttl', type: 'select', label: 'Link works for', options: TTLS }],
    onSave: v => makeLink(c, v.ttl) });
}
// Makes the link at the moment of Create link, with the chat as it is then. Gives nothing when the question can close,
// and the words for the line under it when trying again may help.
async function makeLink(c, ttl) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT);
  try {
    const j = await SYNC.api('POST', '/share', { chat: copyOf(c), ttl }, stop.signal);
    keep([...shares, { id: j.id, title: c.title, chatId: c.id, at: Date.now(), ...(Number.isFinite(j.endsAt) ? { endsAt: j.endsAt } : {}) }]);
    await copyText(location.origin + j.url, null); toast('Link copied. Anyone with it can read this chat.');
    return null;
  } catch (e) {
    // The server refuses a chat that another device deleted (409): trying again would not help. The news of the delete is fetched at once.
    if (e.message === 'HTTP 409') { toast('This chat was deleted on another device, so it cannot be shared.'); SYNC.pull(); return null; }
    return 'The link could not be made. Try again.';
  } finally { clearTimeout(timer); }
}
// The / command that shares the open chat. A private chat is never shared.
export const shareCommand = { name: 'share', note: 'share this chat with a link', run: ({ chat }) => { if (chat && !chat.private) shareChat(chat); else toast('Open a saved chat first'); } };
const maskOnAny = c => !!(c.maskMap && Object.keys(c.maskMap).length);
// Says whether every link stopped working: false when the server could not be reached.
export async function unshare(list) {
  for (const x of list) {
    // A link the server no longer has (404) was taken back already, by a delete of its chat on another device: that is done too.
    try { await SYNC.api('DELETE', '/share/' + x.id, {}); } catch (e) { if (e.message !== 'HTTP 404') { toast('The server could not be reached.'); return false; } }
    keep(shares.filter(y => y.id !== x.id));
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
const timeOf = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// When a link was made (and its copy last brought up to date), and until when it works: a link of before, made without
// an end, works until sharing is stopped. A link opens the public page in a tab of its own, to see what others see.
function detailOf(x) {
  const s = el('span'), a = el('a'); a.href = shareUrl(x); a.target = '_blank'; a.rel = 'noopener'; a.textContent = shareUrl(x);
  const updated = Number.isFinite(x.updatedAt) ? `, updated ${dayOf(x.updatedAt)}` : '';
  const ends = Number.isFinite(x.endsAt) ? ` · ends ${dayOf(x.endsAt)} at ${timeOf(x.endsAt)}` : ' · works until you stop sharing';
  s.append(`shared on ${dayOf(x.at)}${updated}${ends} · `, a);
  return s;
}
// The rows a list in Settings shows (a search hides the others), and the place of the row of key among them.
const shownRows = box => [...box.querySelectorAll('.pn-row')].filter(r => !r.closest('[hidden]'));
export const placeIn = (box, key) => shownRows(box).findIndex(r => r.dataset.key === key);
// A list of Data controls or Storage drawn anew after a row left it (draw(box) draws it), and only that list: the
// focus does not wait for the rest of the page, such as the shared links, which the server is asked for. What was
// typed in its search stays. The focus goes to the row that took the place at of the row that left, or the last row;
// to the search when it hides every row; and else, or when at is null, to what fallback() gives.
export async function drawAgain(box, draw, at, fallback) {
  const typed = (box.querySelector('.list-search input') || {}).value || '';
  await draw(box);
  const search = box.querySelector('.list-search input');
  if (search && typed) { search.value = typed; search.dispatchEvent(new Event('input')); }
  const rows = at == null ? [] : shownRows(box);
  const to = rows.length ? rows[Math.min(Math.max(at, 0), rows.length - 1)].querySelector('.btn') : search && typed && at != null ? search : fallback();
  if (!to) return;
  if (!to.matches('button, input')) to.tabIndex = -1;
  to.focus();
}
// The list waits for the server's list of links, so that a link made on another device is in it too. Meanwhile the
// list that was drawn last stays.
export async function fillShares(box) {
  if (SYNC.on()) await loadShares();
  drawShares(box);
}
function drawShares(box) {
  box.textContent = '';
  sectionHead(box, { count: SYNC.on() && shares.length ? shares.length : null });
  if (!SYNC.on()) { box.appendChild(settingList({ id: 'setShares', empty: 'Sharing needs the Sleutel server: open Sleutel through its own web address.' })); return; }
  if (shares.length) { const p = el('p', 'data-note'); p.textContent = 'Anyone with one of these links can read that chat.'; box.appendChild(p); }
  // The buttons of a row say which chat they act on: after Stop sharing the focus lands on those of the next row.
  const rows = shares.slice().reverse().map(x => ({ key: x.id, name: x.title || 'Chat', detail: detailOf(x), actions: [
    { label: 'Copy link', ariaLabel: `Copy link to ${x.title || 'Chat'}`, run: () => { copyText(shareUrl(x), null); toast('Link copied'); } },
    { label: 'Stop sharing', ariaLabel: `Stop sharing ${x.title || 'Chat'}`, danger: true, run: () => stopFromList(x, box) },
  ] }));
  box.appendChild(settingList({ id: 'setShares', columns: ['Chat'], rows, search: 'Search shared links',
    empty: 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).' }));
}
// After Stop sharing the row is gone, from the list this device keeps: the focus goes to the row that took its place,
// or to the heading of the section.
async function stopFromList(x, box) {
  const at = placeIn(box, x.id);
  if (await stopSharing(x.title, [x])) await drawAgain(box, drawShares, at, () => document.getElementById('ss-setShares'));
}
