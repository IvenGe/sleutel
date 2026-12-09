// What happens when buttons are pressed: the wiring of the general page.
import { $ } from '../core/dom.js';
import { app } from '../core/app.js';
import { saveChats } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from './toast.js';
import { closeMenu } from './menu.js';
import { setSide } from './theme.js';
import { submit } from '../chat/send.js';
import { renderList } from './sidebar.js';
import { paintJump } from './thread.js';
import { newChat, renderAll } from './navigation.js';
import { addFiles } from './attachments.js';
import { autosize } from './composer.js';
import { openPlusMenu } from './plusmenu.js';
import { exportChats, importChats } from './backup.js';
import { hasAnyKey } from '../core/settings.js';
import { bindStaticFields, closeSettingsDialog, openKeyFor, openSettings, settingsClosed } from './settings.js';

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
  $('openSettings').addEventListener('click', () => hasAnyKey() ? openSettings() : openKeyFor('anthropic'));      // no service yet: its key first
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
    const saved = app.chats.filter(c => !c.private);
    if (!saved.length) { toast('There are no chats to delete'); return; }
    if (!(await confirmDialog('Delete all chats?', `All ${saved.length} chats will be removed ${SYNC.on() ? 'from all your devices' : 'from this browser'}. This can't be undone. Export them first if you want a copy.`, 'Delete all chats'))) return;
    if (app.streaming) app.streaming.controller.abort();
    app.chats = []; app.currentId = null; saveChats(); renderAll(); toast('All chats deleted');
  });
}
function wirePanel() { $('pnClose').addEventListener('click', () => $('panel').close()); }
// The account: sync now, and signing out.
function wireAccount() {
  $('syncNow').addEventListener('click', async () => { await SYNC.pull(); await SYNC.push(); });
  $('signOut').addEventListener('click', async () => {
    if (!(await confirmDialog('Sign out?', 'Your chats stay on your Sleutel server. This browser forgets its copy and your API keys, and you sign in again with your e-mail next time.', 'Sign out'))) return;
    SYNC.signOut();
  });
}
// The message box and the buttons next to it.
function wireComposer() {
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!app.streaming) submit(); } });
  input.addEventListener('paste', e => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addFiles(files); } });
  $('send').addEventListener('click', submit);
  $('attach').addEventListener('click', openPlusMenu);
  $('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
}
// Files dropped on the message box are added to the message; dropped anywhere else they are ignored.
function wireDrop() {
  const comp = $('composer');
  ['dragenter', 'dragover'].forEach(t => comp.addEventListener(t, e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); comp.classList.add('is-drop'); } }));
  ['dragleave', 'drop'].forEach(t => comp.addEventListener(t, () => comp.classList.remove('is-drop')));
  comp.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
}
// The button that jumps to the latest message follows the scrolling and the size of the conversation.
function wireThread() {
  $('scroll').addEventListener('scroll', paintJump, { passive: true });
  $('jumpDown').addEventListener('click', () => { const s = $('scroll'); s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }); });
  if (window.ResizeObserver) new ResizeObserver(() => paintJump()).observe($('thread'));
}
// An open menu no longer stands next to its button once the window changes size, so it closes.
function wireMenus() { window.addEventListener('resize', closeMenu); }
