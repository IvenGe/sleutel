// What happens when buttons are pressed: the wiring of the general page.
import { $, el } from '../core/dom.js';
import { emit, on } from '../core/events.js';
import { app, replyHere } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { LSK } from '../core/storage.js';
import { S } from '../core/settings.js';
import { secretIn } from '../core/passwords.js';
import { SYNC } from '../core/sync.js';
import { filesGoWith } from '../core/stored.js';
import { confirmDialog, toast, toastAction } from './toast.js';
import { closeMenu } from './menu.js';
import { setSide } from './theme.js';
import { setElsewhere, submit } from '../chat/send.js';
import { searchSoon } from './sidebar.js';
import { paintJump } from './thread.js';
import { newChat, openChat, renderAll } from './navigation.js';
import { addFiles } from './attachments.js';
import { autosize, coarse, enterSends, linesOf, paintEnter, readingHere, sendOff } from './composer.js';
import { kb, PLAIN_PASTE } from './shortcuts.js';
import { draftCount } from './drafts.js';
import { openPlusMenu } from './plusmenu.js';
import { exportChats, importChats } from './backup.js';
import { bindStaticFields, closeSettingsDialog, openKeyFor, openSettingsHome, settingsClosed } from './settings.js';
import { moreFold, settingRow } from './controls.js';

export const input = $('input');
// The buttons and boxes of the page itself, part by part. A feature wires its own controls (the plan button, the
// microphone, the / list on the message box), and the Settings dialog its key fields: main.js calls those next to this.
export function wirePage() { wireSidebar(); wireSettingsDialog(); wireChatData(); wirePanel(); wireAccount(); wireComposer(); wireDrop(); wireThread(); wireMenus(); }
function wireSidebar() {
  $('closeSide').addEventListener('click', () => setSide(true));
  $('openSide').addEventListener('click', () => setSide(false));
  $('backdrop').addEventListener('click', () => setSide(true));
  $('newChat').addEventListener('click', newChat);
  // The list follows the box SEARCH_MS after the last key (ui/sidebar.js searchSoon), and at once when it is emptied.
  // Enter draws it at once, and so does ArrowDown, which then goes on into the results: to the first chat found.
  const box = $('search');
  box.addEventListener('input', () => searchSoon());
  box.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    if (e.key === 'Enter') searchSoon(true);
    else if (e.key === 'ArrowDown') {
      searchSoon(true);
      const first = $('chatList').querySelector('.chat-item .chat-link[data-key^="chat:"]');
      if (first) { e.preventDefault(); first.focus(); }
    }
  });
}
// Opening and closing the Settings dialog. Every change in it is saved as it is made, so Done only closes it, as X and
// Esc do. Esc goes first to a field that puts back its saved value, and to a menu that is open.
function wireSettingsDialog() {
  const d = $('settings');
  $('openSettings').addEventListener('click', () => openSettingsHome());                // no service yet: its key first
  $('keyHintBtn').addEventListener('click', () => openKeyFor('anthropic'));
  $('setClose').addEventListener('click', closeSettingsDialog);
  $('setSave').addEventListener('click', closeSettingsDialog);
  d.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.defaultPrevented) return; e.preventDefault(); if (!document.querySelector('.menu')) closeSettingsDialog(); });
  d.addEventListener('cancel', e => { e.preventDefault(); closeSettingsDialog(); });
  d.addEventListener('close', settingsClosed);
  bindStaticFields();
}
// All chats at once: export, import, and deleting them.
function wireChatData() {
  $('exportBtn').addEventListener('click', exportChats);
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', e => { if (e.target.files[0]) importChats(e.target.files[0]); e.target.value = ''; });
  $('wipeBtn').addEventListener('click', async () => {
    const list = saved(), n = list.length;
    if (!n) { toast('There are no chats to delete'); return; }
    if (!(await confirmDialog('Delete all chats?', `${wipeText(n, linksTo(list))} Export ${n === 1 ? 'it' : 'them'} first if you want a copy.`, 'Delete all chats'))) return;
    if (app.streaming) app.streaming.controller.abort();
    const all = app.chats, ids = all.map(c => c.id);
    SYNC.deleted(ids); app.currentId = null; saveChats();     // they leave the list, and their deletes go to the server (core/sync.js)
    filesGoWith(all);                               // their files on the server go too, once the server has the deletes (core/stored.js)
    renderAll(); toast('All chats deleted');
    emit('chats-deleted', ids);                       // the list of shared links lets theirs go at once (features/shares.js)
  });
  chatRows();
}
const saved = () => app.chats.filter(c => !c.private);             // a private chat is never saved, so never deleted here
// The shared links, as features/shares.js last told (it says so whenever its list changes). A deleted chat takes its
// links along: the server takes them back.
let shared = [];
const linksTo = list => shared.filter(x => list.some(c => c.id === x.chatId)).length;
// What Delete all removes, with the count in words: 'Removes all 12 chats from all your devices.', the links that stop
// working with them, and where they stay: with an account on the Sleutel server in its trash (Settings › Data controls ›
// Deleted chats, for up to 60 days: features/trash.js); without one they are gone for good.
const wipeText = (n, links) => `Removes ${n === 1 ? 'your one chat' : n ? `all ${n} chats` : 'all your chats'} ${SYNC.on() ? 'from all your devices' : 'from this browser'}.${
  !links ? '' : ` ${n === 1 ? 'Its' : 'Their'} ${links === 1 ? 'shared link stops' : `${links} shared links stop`} working too.`} ${!SYNC.on() ? 'This can\'t be undone.'
  : n === 1 ? 'It stays in Settings › Data controls › Deleted chats for up to 60 days; its attached files are removed now.'
    : 'They stay in Settings › Data controls › Deleted chats for up to 60 days; their attached files are removed now.'}`;
// Settings › Data controls › Your chats. index.html holds the buttons, so that the page data finds the block by
// #exportBtn and the listeners above stay; here they become rows, with the help in a fold.
function chatRows() {
  const block = $('exportBtn').closest('[data-part]');
  const rows = [
    settingRow({ name: 'Export chats', desc: 'A .json file with your projects and saved chats; private chats are left out.', control: $('exportBtn') }),
    settingRow({ name: 'Import chats', desc: 'Adds the chats and projects of an export that are not here yet. A Sleutel export, or the export of ChatGPT or Claude.ai (the zip or its conversations.json).', control: $('importBtn') }),
    settingRow({ name: 'Delete all chats', desc: wipeText(0, 0), control: $('wipeBtn'), danger: true }),
  ].map(r => r.row);
  rows[1].querySelector('.set-row-ctl').appendChild($('importFile'));       // the file picker of Import: out of sight, and named by its id
  const help = moreFold($('chatsHelp'));
  block.textContent = ''; block.append(...rows, help);
  // The line of Delete all says how many chats it removes, and their links. Whatever changes the chats (a sync, an
  // import, a chat deleted from a list in Settings) draws the list in the sidebar again, and the line follows that list.
  const paint = () => { const list = saved(); $('wipeBtn-d').textContent = wipeText(list.length, linksTo(list)); };
  new MutationObserver(paint).observe($('chatList'), { childList: true });
  on('shares-changed', list => { shared = list; paint(); });
  paint();
}
function wirePanel() { $('pnClose').addEventListener('click', () => $('panel').close()); }
// The account: sync now, and signing out.
function wireAccount() {
  $('syncNow').addEventListener('click', async () => { await SYNC.pull(); await SYNC.push(); });
  // What was written in the message box and not sent is kept in this browser alone (ui/drafts.js): it goes with its copy.
  $('signOut').addEventListener('click', async () => {
    const unsent = draftCount() > 0 ? ' What you wrote and did not send goes too.' : '';
    if (!(await confirmDialog('Sign out?', `Your chats stay on your Sleutel server. This browser forgets its copy and your API keys, and you sign in again with your e-mail next time.${unsent}`, 'Sign out'))) return;
    await signOut();
  });
  accountRows();
}
// Sign out (SYNC-DESIGN 5.9): sync first sends what it can. When something is still not on the server, nothing is
// removed before the person chose: Stay signed in; Download them first (the file of Export chats, then the question
// comes again); or Sign out and remove them (local-copy-dropped-unsynced).
async function signOut() {
  const slow = setTimeout(() => toast('Sending your last changes to the server…'), 1000);
  let ask;
  try { ask = await SYNC.signOut(); } finally { clearTimeout(slow); }
  while (ask) {
    const n = ask.count, what = n === null ? 'Some changes may not be' : n === 1 ? '1 change is not' : `${n} changes are not`;
    const answer = await confirmDialog('Not everything is on the server',
      `${what} on the server yet${ask.reason ? ` (${ask.reason})` : ''}. Signing out removes ${n === 1 ? 'it' : 'them'} from this browser.`,
      n === 1 ? 'Sign out and remove it' : 'Sign out and remove them', { danger: true, alt: n === 1 ? 'Download it first' : 'Download them first', cancel: 'Stay signed in' });
    if (answer === true) { await SYNC.signOut({ remove: true }); return; }
    if (answer !== 'alt') return;
    await exportChats();
    // Sent meanwhile: nothing is lost by signing out.
    ask = SYNC.unsent();
    if (!ask) { await SYNC.signOut({ remove: true }); return; }
  }
}
// Settings › Account. index.html holds the controls, so that the page data finds the block by #acctField; here they
// become rows: the e-mail with the state of sync (ui/syncstate.js) and Sync now, and Sign out. ui/settings.js writes
// the e-mail and the help, which goes in a fold.
function accountRows() {
  const block = $('acctField');
  const rows = [
    settingRow({ name: $('acctMail'), desc: $('syncState'), control: $('syncNow') }),
    settingRow({ name: 'Sign out', desc: 'This browser forgets its copy and your keys; your chats stay on the server.', control: $('signOut'), danger: true }),
  ].map(r => r.row), help = moreFold($('acctHelp'));
  block.textContent = ''; block.append(...rows, help);
}
// The message box and the buttons next to it. Enter waits, as Send does, while a file of the message is being read.
// Enter sends where this device says so (ui/composer.js enterSends: on a computer, unless chosen otherwise), and makes a
// new line as the browser does elsewhere (a phone); Ctrl+Enter (⌘Enter on a Mac) always sends, Shift+Enter never. A list
// that takes Enter in the box (the / list, features/prompts.js) has it before this: it listens first, and captures.
// While a reply is being written in the chat that is open, Enter does nothing (Send is Stop reply); while one is being
// written in another chat, Enter and Send go to submit, which sends nothing then and says so here: where the reply is
// being written, with a step that opens that chat (a chat the list does not show, a private one, is another chat). A
// reply that waits for the OK of a command goes no further until it is answered there, and the words say that.
// Once that reply is done (finished, stopped or failed; a work plan between its steps is not done), a toast says so,
// also to a screen reader, which hears nothing else of another chat: unless that chat is open by then (its own status
// line says it), another toast has taken the place of the one that said to wait (it says something newer), or the chat
// is gone from the list (deleted, or Sleutel locked: nothing of it is named then). A reply ends in several ways that
// tell no word of their own (a work plan that was made or stopped), so the page looks twice a second while one is
// waited for; a next step of a work plan starts in the same moment as the one before ends, and is the same work.
const writtenIn = title => title ? `“${title}”` : 'another chat';
let waitFor = null;                          // the reply a toast said to wait for: { id, timer, shows }
function waitedFor(id, title) {
  const words = app.waiting.has(id) ? `The reply in ${writtenIn(title)} waits for your OK of a command. Answer it there, then send this.`
    : `A reply is being written in ${writtenIn(title)}. Send this once it is done.`;
  if (waitFor) clearInterval(waitFor.timer);
  const w = waitFor = { id, timer: 0, shows: true }, over = () => { w.shows = false; };
  const t = toastAction(words, 'Open it', () => { over(); if (app.chats.some(c => c.id === id)) openChat(id); }, over);
  w.timer = setInterval(() => {
    if (waitFor !== w) { clearInterval(w.timer); return; }
    if (app.streaming && app.streaming.chatId === id) return;
    clearInterval(w.timer); waitFor = null;
    const other = !w.shows && $('toast').classList.contains('is-on');
    t.close();
    if (app.currentId !== id && !other && app.chats.some(c => c.id === id)) toast(`The reply in ${writtenIn(title)} is done. You can send your message now.`);
  }, 500);
}
function wireComposer() {
  setElsewhere(waitedFor);
  // The browser does not put back what the box held when Back returns to this page (a share into an open Sleutel is a page
  // load of its own): that would cover the draft the box was filled with (ui/drafts.js), and the next key write it over.
  // Only while the page loads, as the browser puts the old text back by then: kept on, Chrome on Android tells the
  // keyboard to show no word suggestions for every message typed on a phone.
  input.setAttribute('autocomplete', 'off');
  const back = () => setTimeout(() => input.removeAttribute('autocomplete'), 0);
  if (document.readyState === 'complete') back(); else window.addEventListener('load', back, { once: true });
  input.addEventListener('input', autosize);
  paintEnter(); matchMedia('(pointer: coarse)').addEventListener('change', paintEnter);
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    if (!enterSends() && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (replyHere()) return;
    if (readingHere()) { toast('The files are still being read. Send the message once they are there.'); return; }
    submit();
  });
  // The keys that paste as plain text: the paste that follows them goes into the box, however long. Ctrl+Shift+V, and on
  // a Mac ⌥⇧⌘V (Paste and Match Style) or ⇧⌘V: Cmd and Shift, with or without Option. Option changes e.key on a Mac
  // (⌥⇧⌘V gives '◊'), so the key is known by its place, KeyV, as well as by its letter. Ctrl+Alt+Shift+V is none (AltGr
  // with Shift on some keyboards).
  input.addEventListener('keydown', e => {
    const v = e.code === 'KeyV' || String(e.key || '').toLowerCase() === 'v';
    plainPaste = v && e.shiftKey && (e.metaKey || (e.ctrlKey && !e.altKey)) ? Date.now() : 0;
  });
  input.addEventListener('paste', pasted);
  // An empty Send (ui/composer.js syncSend marks it aria-disabled) keeps the focus, and a click on it sends nothing,
  // nor while a file of the message is being read. While a reply is written in this chat it is Stop.
  $('send').addEventListener('click', () => { if (!replyHere() && (sendOff() || readingHere())) return; submit(); });
  $('attach').addEventListener('click', openPlusMenu);
  $('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
}
// A paste with files. A copy from a spreadsheet, a document or a web page holds its text, its markup and a picture of the
// same table or page: the browser pastes the text and nothing is attached. Otherwise the files are attached, and the
// browser pastes the text with them, unless it is nothing but the names of those files (a file copied in a file manager
// comes with its name or its path). A paste of text alone that is long (more than PASTE_CHARS characters or PASTE_LINES
// lines: a log, a file's contents) becomes an attachment of its own, 'Pasted text.txt' (then 'Pasted text 2.txt' and on
// among the files of this box), so that the box stays small enough to write in; its chip puts it back in the box (ui/
// composer.js). It goes as any attached text goes: the privacy mask reads it, the draft keeps it, a private chat keeps
// nothing of it. Ctrl+Shift+V (⌥⇧⌘V on a Mac) pastes it into the box as before. The first time on this device a toast
// says so, once; after that a screen reader is told each time, as the box stays empty (said, a line of its own that
// shows nothing).
// Two texts stay in the box as any paste did before, however long:
// - one that holds a saved password or a key Sleutel uses, while Sleutel warns before such a message goes (Settings ›
//   Passwords & keys): Send asks about what is in the box (chat/send.js mayGoOut), not about what is attached;
// - one that the draft of the box could not keep with its files, so that a reload would lose it (the text is nowhere
//   else): a draft keeps DRAFT_FILES characters of files, each counted as ui/drafts.js fit counts it (its block with 200
//   more, and its name), and 1,000,000 of what is typed.
const PASTE_CHARS = 4000, PASTE_LINES = 80, PASTE_TOLD = LSK('pasteTold'), DRAFT_FILES = 4e5;
let plainPaste = 0;
const warnsOf = text => !(S.vaultOpts && S.vaultOpts.warnSend === false) && !!secretIn(text);
const keptSize = (name, block) => 200 + (typeof block.text === 'string' ? block.text.length : 0) + (block.source && typeof block.source.data === 'string' ? block.source.data.length : 0) + name.length;
function draftKeeps(list, name, text) {
  let room = DRAFT_FILES;
  for (const f of list) { const b = f && f.block; if (!b || b.fileRef) continue; const n = keptSize(String(f.name || ''), b); if (n <= room) room -= n; }
  return keptSize(name, { text: `<file name="${name}">\n${text}\n</file>` }) <= room;
}
let said = null;
function sayPasted(name, text) {
  if (!said) { said = el('div', 'sr'); said.setAttribute('role', 'status'); $('composer').appendChild(said); }
  const n = linesOf(text), words = `${name.replace(/\.txt$/, '')} added as an attachment, ${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}.`;
  said.textContent = '';
  setTimeout(() => { said.textContent = words; }, 100);
}
function pasted(e) {
  const cd = e.clipboardData, files = [...(cd?.files || [])], plain = !!plainPaste && Date.now() - plainPaste < 2000;
  plainPaste = 0;
  if (!files.length) {
    const text = cd?.getData('text/plain') || '';
    if (plain || (text.length <= PASTE_CHARS && linesOf(text) <= PASTE_LINES) || warnsOf(text)) return;
    const list = app.pendingFiles, taken = new Set([...list.map(f => f.name), ...app.reading.filter(r => r.list === list && !r.gone).map(r => r.name)]);
    let name = 'Pasted text.txt';
    for (let k = 2; taken.has(name); k++) name = `Pasted text ${k}.txt`;
    if (!draftKeeps(list, name, text)) return;
    e.preventDefault();
    addFiles([new File([text], name, { type: 'text/plain' })], { pasted: true });
    let told = true;
    try { told = !!localStorage.getItem(PASTE_TOLD); if (!told) localStorage.setItem(PASTE_TOLD, '1'); } catch { /* storage refused: say nothing */ }
    // The keys that keep a paste in the box, as the list of shortcuts writes them here (⌥⇧⌘V on a Mac); a touch screen
    // has no such keys.
    if (!told) toast('Long text added as an attachment. Use Put it in the box on the chip to edit it there' + (coarse() ? '.' : `, or paste with ${kb(PLAIN_PASTE)} to keep it in the box.`));
    else sayPasted(name, text);
    return;
  }
  const text = cd.getData('text/plain') || '';
  if (text.trim() && cd.getData('text/html')) return;
  addFiles(files);
  const names = new Set(files.map(f => f.name)), base = line => { const n = line.split(/[\\/]/).pop(); try { return decodeURIComponent(n); } catch { return n; } };
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.every(l => names.has(base(l)))) e.preventDefault();
}
// Files brought in from outside the page (a file manager, the desktop, another app) can be dropped anywhere: an overlay
// says so while they are over the page, and they go into the message box of what is open. An open dialog (Settings, a
// panel, the editor, a question, the unlock dialog) keeps its drops: nothing is added there, as nothing is added to a
// message while a dialog stands over it. A drag that began in the page (a picture of a reply) brings in nothing: it
// shows no overlay, and only the message box takes its file, as it always did.
function wireDrop() {
  const zone = el('div', 'drop-zone');
  zone.id = 'dropZone'; zone.hidden = true; zone.setAttribute('aria-hidden', 'true');
  zone.textContent = 'Drop files to add them to your message';
  document.body.appendChild(zone);
  // inside: a drag of the page itself is on. Its dragend does not come when what was dragged left the page meanwhile (a
  // reply drawn anew): a drop, or the next press, ends it too.
  let inside = false, late = 0;
  const off = () => { clearTimeout(late); zone.hidden = true; };
  const brought = e => !inside && !!e.dataTransfer?.types?.includes('Files');
  const shut = () => !!document.querySelector('dialog[open]');
  document.addEventListener('dragstart', () => { inside = true; });
  document.addEventListener('dragend', () => { inside = false; off(); });
  window.addEventListener('pointerdown', () => { inside = false; }, true);
  // A file or a link dropped beside the message box is not opened by the browser in place of Sleutel, which would take a
  // reply in the making with it. Text dragged onto a field that takes it is left to the browser: it goes in there.
  const keep = e => { if (e.dataTransfer?.types?.includes('Files') || !takesText(e.target)) e.preventDefault(); };
  // The overlay stays while dragovers come (the browser sends them over and over while the drag is over the page) and
  // goes 400 ms after the last one: no browser says for sure that a drag left the window.
  const over = e => {
    if (!brought(e)) { if (e.type === 'dragover') keep(e); return; }
    e.preventDefault();
    if (shut()) { e.dataTransfer.dropEffect = 'none'; off(); return; }
    e.dataTransfer.dropEffect = 'copy';
    zone.hidden = false; clearTimeout(late); late = setTimeout(off, 400);
  };
  window.addEventListener('dragenter', over);
  window.addEventListener('dragover', over);
  // Out of the window, where a browser says so: the drag leaves for nothing in the page, at a point outside it.
  window.addEventListener('dragleave', e => {
    if (brought(e) && !e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)) off();
  });
  window.addEventListener('drop', e => {
    off();
    const files = [...(e.dataTransfer?.files || [])];
    if (!brought(e)) {
      keep(e);
      const box = inside && files.length && e.target instanceof Element && e.target.closest('#composer');
      inside = false;
      if (box) { e.preventDefault(); addFiles(files); }
      return;
    }
    e.preventDefault();
    if (shut() || !files.length) return;
    addFiles(files); input.focus();
  });
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && !zone.hidden) off(); });
}
// Whether the browser puts dragged text into this element: a text field that can be typed in, or editable content.
const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password']);
function takesText(t) {
  if (!(t instanceof Element)) return false;
  if (t.isContentEditable) return true;
  const f = t.closest('input, textarea');
  return !!f && !f.disabled && !f.readOnly && (f.localName === 'textarea' || TEXT_TYPES.has(f.type));
}
// The button that jumps to the latest message follows the scrolling and the size of the conversation.
function wireThread() {
  $('scroll').addEventListener('scroll', paintJump, { passive: true });
  // Down to the latest message; at once when motion is reduced (Settings › Appearance, or the device), as CSS cannot
  // stop a smooth scroll that a script asks for.
  $('jumpDown').addEventListener('click', () => {
    const s = $('scroll'), still = document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    s.scrollTo({ top: s.scrollHeight, behavior: still ? 'instant' : 'smooth' });
  });
  if (window.ResizeObserver) new ResizeObserver(() => paintJump()).observe($('thread'));
}
// An open menu no longer stands next to its button once the window changes size, so it closes.
function wireMenus() { window.addEventListener('resize', closeMenu); }
