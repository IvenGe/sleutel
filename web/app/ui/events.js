// What happens when buttons are pressed: the wiring of the general page.
import { $ } from '../core/dom.js';
import { emit, on } from '../core/events.js';
import { app } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { filesGoWith } from '../core/stored.js';
import { confirmDialog, toast } from './toast.js';
import { closeMenu } from './menu.js';
import { setSide } from './theme.js';
import { submit } from '../chat/send.js';
import { renderList } from './sidebar.js';
import { paintJump } from './thread.js';
import { newChat, renderAll } from './navigation.js';
import { addFiles } from './attachments.js';
import { autosize, readingHere } from './composer.js';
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
  $('search').addEventListener('input', renderList);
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
    settingRow({ name: 'Import chats', desc: 'Adds the chats and projects of an export that are not here yet.', control: $('importBtn') }),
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
function wireComposer() {
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (app.streaming) return;
    if (readingHere()) { toast('The files are still being read. Send the message once they are there.'); return; }
    submit();
  });
  input.addEventListener('paste', pasted);
  $('send').addEventListener('click', submit);
  $('attach').addEventListener('click', openPlusMenu);
  $('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
}
// A paste with files. A copy from a spreadsheet, a document or a web page holds its text, its markup and a picture of the
// same table or page: the browser pastes the text and nothing is attached. Otherwise the files are attached, and the
// browser pastes the text with them, unless it is nothing but the names of those files (a file copied in a file manager
// comes with its name or its path).
function pasted(e) {
  const cd = e.clipboardData, files = [...(cd?.files || [])];
  if (!files.length) return;
  const text = cd.getData('text/plain') || '';
  if (text.trim() && cd.getData('text/html')) return;
  addFiles(files);
  const names = new Set(files.map(f => f.name)), base = line => { const n = line.split(/[\\/]/).pop(); try { return decodeURIComponent(n); } catch { return n; } };
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.every(l => names.has(base(l)))) e.preventDefault();
}
// Files dropped on the message box are added to the message; dropped anywhere else they are ignored.
function wireDrop() {
  const comp = $('composer');
  ['dragenter', 'dragover'].forEach(t => comp.addEventListener(t, e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); comp.classList.add('is-drop'); } }));
  ['dragleave', 'drop'].forEach(t => comp.addEventListener(t, () => comp.classList.remove('is-drop')));
  comp.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  // A file or a link dropped beside the message box is not opened by the browser in place of Sleutel, which would take a
  // reply in the making with it. Text dragged onto a field that takes it is left to the browser: it goes in there.
  const keep = e => { if (e.dataTransfer?.types?.includes('Files') || !takesText(e.target)) e.preventDefault(); };
  window.addEventListener('dragover', keep);
  window.addEventListener('drop', keep);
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
