// Shared links: a read-only copy of a chat that anyone with the link can open.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { emit, on } from '../core/events.js';
import { S } from '../core/settings.js';
import { app } from '../core/app.js';
import { answerOf } from '../core/chats.js';
import { ownText, pastedText } from '../core/message.js';
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openEditor } from '../ui/editor.js';
import { actButton } from '../ui/message.js';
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
// The server's list of links, also those made on another device. Gives whether the server answered it. A list that
// cannot be had leaves the last one, and Settings says so (loadFailed: the error of the last load, for its words; known:
// a list came in this page load, so that 'No shared chats' is said only when the server said so).
let loadFailed = null, known = false, askedAt = 0;
export async function loadShares() {
  if (!SYNC.on()) return false;
  askedAt = Date.now();
  try { keep(((await SYNC.api('GET', '/shares')).shares || []).filter(x => !deletedChats.has(x.chatId))); loadFailed = null; known = true; return true; }
  catch (e) { loadFailed = e; return false; }
}
// The list is first asked for four seconds after the load. While no list came in this page load (that ask failed:
// nginx restarting, a slow server; or it could not be made, as sync was not on yet because the sign-in check of the load
// failed too), it is asked again, once at a time: after a round of sync that ended well (core/sync.js tells 'ok' at the
// end of each), at most once a minute after the last ask (at once after the first round when none was made), and when
// the device comes back online. Not before those four seconds. A reason to ask that comes while an ask is on its way
// (the device came back online while that one was failing) asks once more after it.
let asking = null, started = false, more = false;
const askAgain = () => {
  if (known || !started || !SYNC.on()) return;
  if (asking) { more = true; return; }
  asking = loadShares().finally(() => { asking = null; if (more) { more = false; askAgain(); } });
};
setTimeout(() => { started = true; askAgain(); }, 4000);
on('sync-state-changed', s => { if (s === 'ok' && Date.now() - askedAt >= 60000) askAgain(); });
addEventListener('online', askAgain);
// A deleted chat takes its links along (the server takes them back), so the question of a delete says so; while the list
// is not known (it could not be had yet), it says so of any links the chat may have.
export const linksNote = id => {
  const n = sharesOf(id).length;
  if (!n && !known && SYNC.on()) return 'If it has shared links, they stop working too.';
  return n > 1 ? `Its ${n} shared links stop working too.` : n ? 'Its shared link stops working too.' : '';
};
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
// What a copy shows of the chat as the page shows it now: the file names but not their contents, and nothing else (no
// reasoning, steps, sources, memory blocks, or a message that is still being written). A text pasted into a question is
// part of what the person wrote (core/message.js ownText), as it was before a long paste became an attachment: it is in
// the text of the question, and its name is not among the files.
// A question that holds such a text is marked (PASTED, a key that is not sent: JSON leaves out a symbol), so that the
// questions of Share link and Update link say that those texts are in the copy.
const PASTED = Symbol('pasted');
// A reply the person edited (chat/versions.js editedReply) says so in the line under it, as 'Edited by you' does in the
// chat: whoever reads the copy would take the person's words for the model's. The server keeps that line as it is sent,
// at most 80 characters (api/lib/shares.js cleanOf), so a long model name gives way to the note, never the note to it.
const EDITED = ', edited by the person who shared this';
const writtenBy = m => {
  const name = modelName(m.provider || 'anthropic', m.model);
  if (!Number.isFinite(m.edited)) return name;
  return name ? name.slice(0, 80 - EDITED.length) + EDITED : 'Edited by the person who shared this';
};
const shownOne = m => (m.role === 'user'
  ? { role: 'user', text: ownText(m), files: (m.content || []).filter(b => b.fileName && pastedText(b) === null).map(b => b.fileName),
    ...((m.content || []).some(b => pastedText(b) !== null) ? { [PASTED]: true } : {}) }
  : { role: 'assistant', text: stripMemory(answerOf(m)), model: writtenBy(m) });
const shows = m => !!(m.text || (m.files && m.files.length));
const shownOf = c => c.messages.filter(m => !m.pending).map(shownOne).filter(shows);
const PASTES = 'the texts you pasted into your messages are in it', PASTES_LINE = ' The texts you pasted into your messages are in it.';
// The rules of a copy, the same numbers as the server's (api/lib/shares.js cleanOf, which applies them again): the last
// messages of the chat, at most 500 of them and at most 8,000,000 characters of text in all, each text counted as the
// copy keeps it (cut to 200,000 characters and a line that says the rest is not in it, a code block of a reply closed
// before that line). Walking back from the last message, a message that would take the total past 8,000,000 ends the
// copy; the last message is always kept. Only those go to the server, so a long chat is not refused as too large, and the
// server holds a copy a view of which fits in its memory.
const MOST = 500, MOST_TEXT = 200000, MOST_CHARS = 8000000, REST = '\n\n[The rest of this message is not in the shared copy.]';
const FENCE = '`'.repeat(3), OPENS = /^`{3}/, CLOSES = /^`{3}\s*$/;
const inCode = t => { let open = false; for (const l of t.split('\n')) open = open ? !CLOSES.test(l) : OPENS.test(l); return open; };
const textOf = m => {
  const t = String(m.text || '');
  if (t.length <= MOST_TEXT) return t;
  const head = t.slice(0, MOST_TEXT);
  return head + (m.role !== 'user' && inCode(head) ? '\n' + FENCE : '') + REST;
};
// The copy that is sent ({ id, title, messages: the kept ones }), how many messages of the chat came before them
// (before, which the server adds to what it says was left out), and how many the chat shows in all (total).
function copyOf(c) {
  const all = shownOf(c), kept = [];
  let chars = 0;
  for (let i = all.length - 1; i >= 0 && kept.length < MOST; i--) {
    const m = all[i], text = textOf(m);
    if (kept.length && chars + text.length > MOST_CHARS) break;
    chars += text.length; kept.push({ ...m, text });
  }
  return { chat: { id: c.id, title: c.title, messages: kept.reverse() }, before: all.length - kept.length, total: all.length, pasted: kept.some(m => m[PASTED]) };
}
// The copy of Share this reply: of what the copy of the chat shows (shownOf), the reply at place i of the chat and the
// question nearest before it (none when the reply stands first), each cut as textOf cuts it, and nothing else of the chat.
// A reply that Continue went on with (chat/send.js continueReply: a question of Sleutel's own words, cont, then the rest
// of the reply) is one reply: under its rest, the parts before it join its text, in their order, and the question is the
// person's own, before its first part (never the words of Continue). None for a message that is no finished reply with
// text. asked: whether a question is in it; pasted: whether that question holds a pasted text (PASTED).
export function partOf(c, i) {
  const m = c && c.messages[i];
  if (!m || m.role === 'user' || m.pending) return null;
  const reply = shownOne(m);
  if (!reply.text) return null;
  let j = i - 1;
  for (; j >= 1 && c.messages[j] && c.messages[j].cont; j -= 2) {
    const before = c.messages[j - 1];
    if (!before || before.role !== 'assistant' || before.pending) break;
    reply.text = shownOne(before).text + reply.text;
  }
  let asked = null;
  for (; j >= 0 && !asked; j--) { const q = c.messages[j]; if (q && q.role === 'user' && !q.pending && !q.cont && shows(shownOne(q))) asked = shownOne(q); }
  const messages = [...(asked ? [asked] : []), reply].map(x => ({ ...x, text: textOf(x) }));
  return { chat: { id: c.id, title: c.title, messages }, before: 0, total: messages.length, asked: !!asked, pasted: !!(asked && asked[PASTED]) };
}
// How many messages the copy holds, by the answer of the server: those sent, less any it left out itself (its cut counts
// those of before too).
const inCopy = (copy, cut) => Math.max(1, copy.chat.messages.length - Math.max(0, cut - copy.before));
const lastOf = n => (n === 1 ? 'the last message' : `the last ${n} messages`);
// What the person hears once a link is made or brought up to date: that only the last messages are in the copy when the
// server left some out (cut: how many, of the chat), else the words of before.
const madeWords = (copy, cut) => (cut > 0 ? `Link copied. Anyone with it can read ${lastOf(inCopy(copy, cut))} of this chat; ${cut === 1 ? 'the one before them is' : `the ${cut} before them are`} not in the copy.` : 'Link copied. Anyone with it can read this chat.');
// What the person hears once a link of one reply is made: no more than the question and the reply are in it.
const partWords = copy => (copy.asked ? 'Link copied. Anyone with it can read this question and its reply.' : 'Link copied. Anyone with it can read this reply.');
const updatedWords = (copy, cut) => (cut > 0 ? `Link updated. It shows ${lastOf(inCopy(copy, cut))} of the chat as it is now.` : 'Link updated. It shows the chat as it is now.');
// A chat the server refuses as too large (413, larger than the body it takes) cannot be shared by trying again.
const TOO_LARGE = 'This chat is too large to share on this server.';
// How long a new link works, as the server takes it (api/lib/shares.js): a week unless the person picks another.
const TTLS = [['day', 'A day'], ['week', 'A week'], ['month', 'A month'], ['none', 'Until you stop sharing']];
// A chat of which this device has only the list entry yet (sync.js fetches the rest): a copy of it would be empty.
const SLIM = 'This chat is still being fetched from the Sleutel server. Try again in a moment.';
// What the Sleutel server did (core/server.js serverWords). These places have no Reload of their own: a sign-in to this
// site that ran out is renewed in another tab, which keeps this page and a private chat that is open, as a compared
// answer and an agent say (a reload would end the private chat without asking), and Try again or the same button again
// works once that is done.
const words = e => serverWords(e, { elsewhere: true });
// A server that has not answered within 20 seconds counts as one that did not make the link, so that the question
// does not stay busy for good (a link it made all the same is in the list the next time it is read).
const WAIT = 20000;
const NO_SERVER = 'Sharing needs the Sleutel server: open Sleutel through its own web address.';
export function shareChat(c) {
  if (!SYNC.on()) { toast(NO_SERVER); return; }
  if (c._slim) { toast(SLIM); return; }
  const copy = copyOf(c), kept = copy.chat.messages.length;
  const only = kept < copy.total ? `. Only ${kept === 1 ? 'its last message goes' : `its last ${kept} messages go`} into the copy` : '';
  const about = `Anyone with the link can read a copy of this chat as it is now (file names, no file contents${copy.pasted ? '; ' + PASTES : ''})${only}${S.lock ? '. The copy is not encrypted' : ''}${maskOnAny(c) ? '. The copy shows the real names, not the masked ones' : ''}. You can stop sharing at any time.`;
  openEditor({ title: 'Share this chat?', size: 's', saveLabel: 'Create link', values: { ttl: 'week' },
    fields: [{ id: 'about', type: 'note', label: about }, { id: 'ttl', type: 'select', label: 'Link works for', options: TTLS }],
    onSave: v => makeLink(c, v.ttl) });
}
// Share this reply: the question nearest before reply i and that reply, nothing else of the chat (partOf), asked first as
// Share link asks, with what goes into the copy: the chat's title, which the page of the link shows in its head and in
// the title of its tab (and so link previews), file names and no contents, the pasted texts of the question, a copy that
// is not encrypted, and the real names in a chat with masked names. The copy is made when the question opens: the one it
// speaks of is the one that goes.
export function shareReply(c, i) {
  if (!SYNC.on()) { toast(NO_SERVER); return; }
  if (c._slim) { toast(SLIM); return; }
  const copy = partOf(c, i);
  if (!copy) return;
  const what = copy.asked ? 'your question and this reply' : 'this reply';
  // The title as the server keeps it (api/lib/shares.js cleanOf: its first 120 characters); a chat without one is shown as 'Shared chat'.
  const title = String(copy.chat.title || '').slice(0, 120), under = title ? ` under the chat's title “${title}”` : '';
  const about = `Anyone with the link can read ${what}${under}, nothing else of the chat (file names, no file contents${copy.pasted ? '; ' + PASTES : ''})${S.lock ? '. The copy is not encrypted' : ''}${maskOnAny(c) ? '. The copy shows the real names, not the masked ones' : ''}. You can stop sharing at any time.`;
  openEditor({ title: 'Share this reply?', size: 's', saveLabel: 'Create link', values: { ttl: 'week' },
    fields: [{ id: 'about', type: 'note', label: about }, { id: 'ttl', type: 'select', label: 'Link works for', options: TTLS }],
    onSave: v => makeLink(c, v.ttl, copy) });
}
// For the row under a reply (a list that main.js gives to ui/message.js): Share this reply, under a finished reply with text
// of a chat that is not private and whose messages this device has. It shows only while the page has the Sleutel server:
// the page draws the conversation before it knows (core/sync.js init asks /api/me), and a message drawn then is kept as it
// is when sync comes on (ui/thread.js renderThread({ keep: true })), so the button is drawn and shown or hidden as sync is
// (shareShown).
export const shareReplyButton = ({ chat, m, text }) => {
  if (!text || !m || m.pending || !chat || chat.private || chat._slim || !stripMemory(text).trim()) return null;
  // The reply is found again by itself when the button is pressed: its place may have moved since the row was drawn.
  const run = () => { const at = chat.messages.indexOf(m); if (at < 0) toast(GONE); else shareReply(chat, at); };
  const b = actButton({ icon: I.share, label: 'Share this reply', title: 'Share this reply: a link to your question and this reply only', run });
  b.classList.add('act-share');
  shareShown(b);
  return b;
};
const GONE = 'This reply is no longer in the chat, so it was not shared.';
const shareShown = b => { b.style.display = SYNC.on() ? '' : 'none'; };
on('sync-state-changed', () => document.querySelectorAll('#thread .act-share').forEach(shareShown));
// The time zone of this device, so that a day, a week or a month of a link are days of its calendar (api/lib/shares.js
// endOf): the server keeps only the end it gives. None when the browser cannot say.
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; } };
// Makes the link at the moment of Create link, with the chat as it is then (or, for Share this reply, with the copy of one
// reply, part: the server marks the link so, and offers no Update link of it). Gives nothing when the question can close,
// and else the words for the line under it: a chat too large for the server, or what the Sleutel server did (words:
// it could not be reached, did not answer in time or properly, has no room left on its disk, which the server refuses
// with 507 as it keeps the floor of sync, the sign-in to this site ran out, or the server's own words), which say
// whether trying again may help.
async function makeLink(c, ttl, part = null) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT), copy = part || copyOf(c), one = part ? { part: true } : {};
  try {
    const j = await SYNC.api('POST', '/share', { chat: copy.chat, before: copy.before, ...one, ttl, tz: zone() }, stop.signal);
    // A link of one reply keeps the first words of what it shares, as the server names them (label), as its row shows them.
    const label = part && typeof j.label === 'string' && j.label ? { label: j.label } : {};
    keep([...shares, { id: j.id, title: c.title, chatId: c.id, at: Date.now(), ...(Number.isFinite(j.endsAt) ? { endsAt: j.endsAt } : {}), ...one, ...label }]);
    await copyText(location.origin + j.url, null); toast(part ? partWords(copy) : madeWords(copy, Number.isSafeInteger(j.cut) ? j.cut : 0));
    return null;
  } catch (e) {
    // The server refuses a chat that another device deleted (409): trying again would not help. The news of the delete is fetched at once.
    if (e.message === 'HTTP 409') { toast('This chat was deleted on another device, so it cannot be shared.'); SYNC.pull(); return null; }
    if (e.status === 413) return TOO_LARGE;
    return words(stop.signal.aborted ? Object.assign(e, { timedOut: true }) : e);
  } finally { clearTimeout(timer); }
}
// The / command that shares the open chat. A private chat is never shared.
export const shareCommand = { name: 'share', note: 'share this chat with a link', run: ({ chat }) => { if (chat && !chat.private) shareChat(chat); else toast('Open a saved chat first'); } };
const maskOnAny = c => !!(c.maskMap && Object.keys(c.maskMap).length);
// Says whether every link stopped working: false when one did not, or may not have.
export async function unshare(list) {
  let done = 0;
  for (const x of list) {
    // A link the server no longer has (404) was taken back already, by a delete of its chat on another device: that is done too.
    // When links before this one did stop, the words say how many, and speak of the rest only: never that sharing was
    // not stopped, which is wrong for those that did.
    try { await SYNC.api('DELETE', '/share/' + x.id, {}); } catch (e) { if (e.message !== 'HTTP 404') { toast(done ? `${done} of its ${list.length} links stopped working. ` + notStopped(e, list.length - done) : notStopped(e)); return false; } }
    keep(shares.filter(y => y.id !== x.id));
    done++;
  }
  toast('Sharing stopped. The link no longer works.');
  return true;
}
// What a Stop sharing that failed says. That the link still works only when the page knows: the sign-in page answered in
// the API's place, the device is offline, or the server (or nginx or Cloudflare in front of it) refused the request
// (4xx). The server takes the copy away before it writes the list (api/lib/shares.js), which is the safe order, so a
// full disk (507) or another failure of 500 and more may come when the link no longer opens; a request whose connection
// broke may have reached the server too. Those say that sharing may not have stopped, and trying again tells: a link
// that is gone answers 404, which counts as stopped.
const STOP_NO_ROOM = 'The Sleutel server has no room left on its disk. Whoever runs the server can free some space; then choose Stop sharing again.';
// rest: how many links of the chat are left when some before them did stop (0: none stopped, the words speak of sharing).
function notStopped(e, rest = 0) {
  const status = Number.isInteger(e && e.status) ? e.status : 0;
  const known = (e && e.auth) || (status >= 400 && status < 500) || (!status && typeof navigator !== 'undefined' && navigator.onLine === false);
  const them = rest === 1 ? 'The other link' : `The other ${rest} links`;
  const was = rest ? `${them} ${rest === 1 ? 'was' : 'were'} not stopped. ` : 'Sharing was not stopped. ';
  const may = rest ? `${them} may not have stopped. ` : 'Sharing may not have stopped. ';
  return known ? was + words(e) : may + (status === 507 ? STOP_NO_ROOM : words(e));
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
// A link of one reply (Share this reply, part) says so first, with the first words of what it shares (label, as the
// server names them), so that the replies shared from one chat can be told apart. Then when a link was made (and its
// copy last brought up to date), until when it works, and when it was last opened (the server notes a time only, nothing
// about who): a link of before, made without an end, works until sharing is stopped. A link opens the public page in a
// tab of its own, to see what others see.
const endOf = x => (Number.isFinite(x.endsAt) ? `${dayOf(x.endsAt)} at ${timeOf(x.endsAt)}` : '');
const labelOf = x => (x.part && typeof x.label === 'string' && x.label ? `“${x.label}”` : '');
function detailOf(x) {
  const s = el('span'), a = el('a'); a.href = shareUrl(x); a.target = '_blank'; a.rel = 'noopener'; a.textContent = shareUrl(x);
  const updated = Number.isFinite(x.updatedAt) ? `, updated ${dayOf(x.updatedAt)}` : '';
  const ends = endOf(x) ? ` · ends ${endOf(x)}` : ' · works until you stop sharing';
  const opened = Number.isFinite(x.lastOpened) ? ` · last opened ${dayOf(x.lastOpened)} at ${timeOf(x.lastOpened)}` : ' · no opens counted yet';
  const part = x.part ? `One reply · ${labelOf(x) ? labelOf(x) + ' · ' : ''}` : '';
  s.append(`${part}shared on ${dayOf(x.at)}${updated}${ends}${opened} · `, a);
  return s;
}
// What the buttons of a row act on, as a reader hears them: the chat, or one reply of it and its first words.
const rowTarget = x => (x.part ? `one reply of ${x.title || 'Chat'}${labelOf(x) ? ', ' + labelOf(x) : ''}` : x.title || 'Chat');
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
// A list that could not be had says so first, with what the Sleutel server did and a way to ask again; the rows of a
// list that came before in this page load stay under it. 'No shared chats' is said only when the server answered an
// empty list. Once the box is filled anew the focus goes to the line that says the list failed again, drawn anew, so that
// a reader hears it, or to the heading of the section once the list came.
function failedLine(box) {
  const p = el('p', 'data-note'), again = el('button', 'btn btn-small shares-again');
  p.setAttribute('role', 'status'); p.textContent = 'Your shared links could not be loaded. ' + words(loadFailed);
  again.type = 'button'; again.textContent = 'Try again';
  again.onclick = async () => {
    await fillShares(box);
    const to = box.querySelector('.data-note[role=status]') || document.getElementById('ss-setShares');
    if (to) { if (!to.matches('button, input')) to.tabIndex = -1; to.focus(); }
  };
  box.append(p, again);
}
function drawShares(box) {
  box.textContent = '';
  sectionHead(box, { count: SYNC.on() && shares.length ? shares.length : null });
  if (!SYNC.on()) { box.appendChild(settingList({ id: 'setShares', empty: 'Sharing needs the Sleutel server: open Sleutel through its own web address.' })); return; }
  if (loadFailed) failedLine(box);
  if (shares.length) { const p = el('p', 'data-note'); p.textContent = shares.some(x => x.part) ? 'Anyone with one of these links can read that chat, or the one reply it shares.' : 'Anyone with one of these links can read that chat.'; box.appendChild(p); }
  // The buttons of a row say which chat they act on: after Stop sharing the focus lands on those of the next row. A link
  // to a chat can be brought up to date from its ⋯ (a link of no chat has nothing to bring it up to date with, and one of
  // a reply is not brought up to date: the server refuses it, as the whole chat would go under an address given for one reply).
  const rows = shares.slice().reverse().map(x => ({ key: x.id, name: x.title || 'Chat', detail: detailOf(x), actions: [
    { label: 'Copy link', ariaLabel: `Copy link to ${rowTarget(x)}`, run: () => { copyText(shareUrl(x), null); toast('Link copied'); } },
    { label: 'Stop sharing', ariaLabel: `Stop sharing ${rowTarget(x)}`, danger: true, run: () => stopFromList(x, box) },
  ], ...(x.chatId && !x.part ? { menu: [{ label: 'Update link', ariaLabel: `Update link to ${x.title || 'Chat'}`, dialog: true, run: () => updateLink(x, box) }] } : {}) }));
  box.appendChild(settingList({ id: 'setShares', columns: ['Chat'], rows, search: 'Search shared links',
    empty: known && !loadFailed ? 'No shared chats. Share one from its menu in the sidebar (⋯ › Share link).' : '' }));
}
// After Stop sharing the row is gone, from the list this device keeps: the focus goes to the row that took its place,
// or to the heading of the section.
async function stopFromList(x, box) {
  const at = placeIn(box, x.id);
  if (await stopSharing(x.title, [x])) await drawAgain(box, drawShares, at, () => document.getElementById('ss-setShares'));
}
// Update link: the chat as it is now under the same address, which keeps its end. It is asked first, every time from the
// chat as it is then (what goes with it and what the copy shows), as Share link asks. Only from a chat this device has:
// the copy is made of it here.
const ELSEWHERE = 'This chat is not on this device, so its link cannot be updated here.';
// What the server's refusals mean to the person; a link that is gone (ended, or stopped elsewhere) leaves the list.
const NOT_UPDATED = { 'HTTP 410': 'This link has ended. Share the chat again for a new link.', 'HTTP 404': 'This link was stopped on another device.',
  'HTTP 409': 'This chat was deleted on another device, so its link cannot be updated.', 'HTTP 413': TOO_LARGE };
// The server refuses the update of a link of one reply with these words (api/lib/shares.js PART): the list here did not
// know the link for one (a line that lost its mark; the copy keeps it), and nothing was deleted.
const PART = 'This link shares one reply; make a new link for it instead.';
async function updateLink(x, box) {
  const c = (app.chats || []).find(y => y.id === x.chatId);
  if (!c || c.private) { toast(ELSEWHERE); return; }
  if (c._slim) { toast(SLIM); return; }
  const text = `Anyone with the link will see “${c.title || 'Chat'}” as it is now, with what was added since it was shared.${copyOf(c).pasted ? PASTES_LINE : ''}${S.lock ? ' The copy is not encrypted.' : ''}` +
    `${maskOnAny(c) ? ' The copy shows the real names, not the masked ones.' : ''}${endOf(x) ? ` The address stays the same, and the link still ends ${endOf(x)}.` : ' The address stays the same.'}`;
  if (!(await confirmDialog('Update the shared copy?', text, 'Update link'))) return;
  const at = placeIn(box, x.id), copy = copyOf(c);
  try {
    const j = await SYNC.api('PUT', '/share/' + x.id, { chat: copy.chat, before: copy.before });
    keep(shares.map(y => (y.id === x.id ? { ...y, title: c.title || '', ...(Number.isFinite(j.updatedAt) ? { updatedAt: j.updatedAt } : {}) } : y)));
    toast(updatedWords(copy, Number.isSafeInteger(j.cut) ? j.cut : 0));
    // The row stays, with its new day: the focus goes back to its ⋯, where Update link was picked.
    await drawAgain(box, drawShares, null, () => { const r = shownRows(box).find(r => r.dataset.key === x.id); return (r && r.querySelector('.row-menu')) || document.getElementById('ss-setShares'); });
  } catch (e) {
    // A link of one reply: the server says so, the link works as it did, and its row no longer offers Update link. The
    // focus goes to the row's first button, as its ⋯ is gone.
    if (e.status === 409 && e.said === PART) {
      toast(PART);
      keep(shares.map(y => (y.id === x.id ? { ...y, part: true } : y)));
      await drawAgain(box, drawShares, at, () => document.getElementById('ss-setShares'));
      return;
    }
    // Any other failure says what the Sleutel server did (words), the server with no room on its disk too.
    toast(NOT_UPDATED[e.message] || words(e));
    // From here a 409 can only mean a chat deleted on another device (the menu is only on a link of a chat, and the copy
    // is of that chat): the server took all its links along, so they leave this list now, and the pull fetches the news.
    // The chat is not taken for deleted here: the pull can keep it (a chat changed here and not pushed yet is kept,
    // core/sync-rules.js), and a link made of it afterwards must show. A delete the pull brings marks it (chatsDeleted).
    const gone = e.message === 'HTTP 409' ? x.chatId : null;
    if (gone) SYNC.pull();
    // A link that no longer works (ended, stopped, or of a deleted chat) leaves this list too, at once, and then the
    // list is read again.
    if (e.message === 'HTTP 410' || e.message === 'HTTP 404' || e.message === 'HTTP 409') {
      keep(shares.filter(y => y.id !== x.id && y.chatId !== gone && !deletedChats.has(y.chatId)));
      await drawAgain(box, fillShares, at, () => document.getElementById('ss-setShares'));
    }
  }
}
