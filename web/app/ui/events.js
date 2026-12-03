// What happens when buttons are pressed: the wiring of the general page.
import { $ } from '../core/dom.js';
import { PIDS } from '../core/providers.js';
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
import { checkLocal, openSettings, saveSettingsForm } from './settings.js';

export const input = $('input');
// The buttons and boxes of the page itself. A feature wires its own controls (the plan button, the microphone, the / list
// on the message box): main.js calls those next to this one.
export function wirePage() {
  $('closeSide').addEventListener('click', () => setSide(true));
  $('openSide').addEventListener('click', () => setSide(false));
  $('backdrop').addEventListener('click', () => setSide(true));
  $('newChat').addEventListener('click', newChat);
  $('search').addEventListener('input', renderList);
  $('openSettings').addEventListener('click', openSettings);
  $('keyHintBtn').addEventListener('click', openSettings);
  $('setClose').addEventListener('click', () => $('settings').close());
  $('setCancel').addEventListener('click', () => $('settings').close());
  $('setSave').addEventListener('click', saveSettingsForm);
  $('keyShow').addEventListener('click', () => { const show = $('key-anthropic').type === 'password'; PIDS.forEach(p => { $('key-' + p).type = show ? 'text' : 'password'; }); $('fLocalKey').type = show ? 'text' : 'password'; $('keyShow').textContent = show ? 'Hide keys' : 'Show keys'; });
  $('check-local').addEventListener('click', checkLocal);
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => { $('fLocal').value = b.dataset.preset; const ks = $('status-local'); ks.textContent = b.dataset.preset ? '' : 'Local model turned off. Save changes to apply.'; ks.className = 'key-status'; if (b.dataset.preset) checkLocal(); }));
  $('exportBtn').addEventListener('click', exportChats);
  $('importBtn').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', e => { if (e.target.files[0]) importChats(e.target.files[0]); e.target.value = ''; });
  $('pnClose').addEventListener('click', () => $('panel').close());
  $('syncNow').addEventListener('click', async () => { await SYNC.pull(); await SYNC.push(); });
  $('signOut').addEventListener('click', async () => {
    if (!(await confirmDialog('Sign out?', 'Your chats stay on your Sleutel server. This browser forgets its copy and your API keys, and you sign in again with your e-mail next time.', 'Sign out'))) return;
    SYNC.signOut();
  });
  $('wipeBtn').addEventListener('click', async () => {
    const saved = app.chats.filter(c => !c.private);
    if (!saved.length) { toast('There are no chats to delete'); return; }
    if (!(await confirmDialog('Delete all chats?', `All ${saved.length} chats will be removed ${SYNC.on() ? 'from all your devices' : 'from this browser'}. This can't be undone. Export them first if you want a copy.`, 'Delete all chats'))) return;
    if (app.streaming) app.streaming.controller.abort();
    app.chats = []; app.currentId = null; saveChats(); renderAll(); toast('All chats deleted');
  });
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!app.streaming) submit(); } });
  input.addEventListener('paste', e => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addFiles(files); } });
  $('send').addEventListener('click', submit);
  $('attach').addEventListener('click', openPlusMenu);
  $('file').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
  const comp = $('composer');
  ['dragenter', 'dragover'].forEach(t => comp.addEventListener(t, e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); comp.classList.add('is-drop'); } }));
  ['dragleave', 'drop'].forEach(t => comp.addEventListener(t, () => comp.classList.remove('is-drop')));
  comp.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  $('scroll').addEventListener('scroll', paintJump, { passive: true });
  $('jumpDown').addEventListener('click', () => { const s = $('scroll'); s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }); });
  if (window.ResizeObserver) new ResizeObserver(() => paintJump()).observe($('thread'));
  window.addEventListener('resize', closeMenu);
}
