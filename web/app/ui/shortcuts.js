// Keyboard shortcuts, and the list that shows them.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { answerOf, current } from '../core/chats.js';
import { toast } from './toast.js';
import { menuEl } from './menu.js';
import { openPanel } from './panel.js';
import { setSide } from './theme.js';
import { editMessage } from './versions.js';
import { copyText } from '../files/save.js';
import { toBottom } from './thread.js';
import { newChat } from './navigation.js';

/* ---- keyboard shortcuts ---- */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
export const kb = s => IS_MAC ? s.replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧').replace(/Alt\+/g, '⌥') : s;
const SHORTCUTS = [
  ['Ctrl+Shift+O', 'New chat'],
  ['Ctrl+K', 'Search chats'],
  ['Ctrl+B', 'Show or hide the sidebar'],
  ['Ctrl+U', 'Attach files'],
  ['Ctrl+Shift+;', 'Copy the last reply'],
  ['Ctrl+Shift+E', 'Edit your last message'],
  ['Ctrl+End', 'Jump to the latest message'],
  ['Esc', 'Stop the reply that is being written (in the message box)'],
  ['Enter', 'Send'],
  ['Shift+Enter', 'New line'],
  ['/', 'Prompts and commands (at the start of the message box)'],
  ['Ctrl+/  or  ?', 'This list'],
];
export function openShortcuts() {
  openPanel('Keyboard shortcuts', body => {
    const g = el('div', 'kbd-list');
    SHORTCUTS.forEach(([k, what]) => { const a = el('kbd'); a.textContent = kb(k); const b = el('span'); b.textContent = what; g.append(a, b); });
    const p = el('p', 'help'); p.textContent = 'Hover over the buttons under a message for more: copy, edit, branch into a new chat, save as a / prompt, read aloud and download.';
    body.append(g, p);
  });
}
export const shortcutsCommand = { name: 'shortcuts', note: 'show keyboard shortcuts', run: () => openShortcuts() };
const typing = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
// The Stop in the line above the steps of a discussion (ui/steps.js).
const isStop = t => !!t && !!t.classList && t.classList.contains('step-stop');
// Whether a list that takes Esc itself is open on the message box (the / list): main.js hands it over with wireShortcuts.
let listOpen = () => false;
function onKey(e) {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), dlg = !!document.querySelector('dialog[open]');
  if (mod && e.shiftKey && k === 'o') { e.preventDefault(); newChat(); }
  else if (mod && !e.shiftKey && k === 'u' && !dlg) { e.preventDefault(); $('file').click(); }
  else if (mod && !e.shiftKey && k === 'k' && !dlg) { e.preventDefault(); if ($('app').classList.contains('side-closed')) setSide(false); const s = $('search'); s.focus(); s.select(); }
  else if (mod && !e.shiftKey && !e.altKey && k === 'b' && !dlg) { e.preventDefault(); setSide(!$('app').classList.contains('side-closed')); }
  else if (mod && e.shiftKey && (e.key === ';' || e.key === ':' || e.code === 'Semicolon') && !dlg) {
    e.preventDefault(); const c = current(), m = c && [...c.messages].reverse().find(x => x.role === 'assistant' && !x.pending && answerOf(x));
    if (m) copyText(answerOf(m)).then(() => toast('Last reply copied')); else toast('No reply to copy yet');
  }
  else if (mod && e.shiftKey && k === 'e' && !dlg) {
    const c = current(); if (!c) return; let i = c.messages.length - 1; while (i >= 0 && (c.messages[i].role !== 'user' || c.messages[i].planStep)) i--;
    if (i < 0) return; e.preventDefault(); const boxes = $('thread').children; if (boxes[i]) { boxes[i].scrollIntoView({ block: 'center' }); editMessage(c, i, boxes[i]); }
  }
  else if (mod && e.key === 'End' && !typing(e.target)) { e.preventDefault(); toBottom(); }
  else if (mod && e.key === '/' && !dlg) { e.preventDefault(); openShortcuts(); }
  else if (e.key === '?' && !mod && !typing(e.target) && !dlg) { e.preventDefault(); openShortcuts(); }
  // Esc stops a reply from the message box, and from the Stop above a discussion, whose title says so.
  else if (e.key === 'Escape' && (e.target === $('input') || isStop(e.target)) && app.streaming && !listOpen() && !dlg && !menuEl) {
    e.preventDefault(); app.streaming.controller.abort();
  }
}
export function wireShortcuts(isListOpen = listOpen) { listOpen = isListOpen; document.addEventListener('keydown', onKey); }
// Its part of Settings (Prompts & commands › Keyboard shortcuts). What it shows comes later; until then its section
// is left out.
export const shortcutsSettings = { box: 'setKeys' };
