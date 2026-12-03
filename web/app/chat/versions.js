// Versions of a conversation: an earlier answer or an edited question keeps its own branch.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { app } from '../core/app.js';
import { plainText } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { runAssistant } from './send.js';
import { renderThread } from '../ui/thread.js';
import { renderAll } from '../ui/navigation.js';

export const stripV = m => { const { versions, vi, ...rest } = m; return rest; };
export const tailFrom = (chat, i) => chat.messages.slice(i).map((m, k) => k === 0 ? stripV(m) : m);
function setTail(chat, i, versions, vi) { chat.messages = [...chat.messages.slice(0, i), { ...versions[vi][0], versions, vi }, ...versions[vi].slice(1)]; }
function branchAt(chat, i, newTail) {
  const cur = chat.messages[i], versions = cur.versions ? cur.versions.slice() : [];
  versions[cur.versions ? cur.vi : 0] = tailFrom(chat, i);
  versions.push(newTail); setTail(chat, i, versions, versions.length - 1);
}
function switchVersion(chat, i, dir) {
  if (app.streaming) return;
  const cur = chat.messages[i], versions = cur.versions.slice();
  versions[cur.vi] = tailFrom(chat, i);
  setTail(chat, i, versions, Math.max(0, Math.min(versions.length - 1, cur.vi + dir)));
  saveChats(); renderAll();
}
export function verSwitch(chat, m, i, acts) {
  if (!m.versions || m.versions.length < 2) return;
  const w = el('span', 'ver'), a = el('button', '', I.left), b = el('button', '', I.right), t = el('span');
  a.setAttribute('aria-label', 'Previous version'); b.setAttribute('aria-label', 'Next version');
  t.textContent = `${m.vi + 1}/${m.versions.length}`; a.disabled = m.vi === 0; b.disabled = m.vi === m.versions.length - 1;
  a.addEventListener('click', () => switchVersion(chat, i, -1)); b.addEventListener('click', () => switchVersion(chat, i, 1));
  w.append(a, t, b); acts.appendChild(w);
}
export function editMessage(chat, i, box) {
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  const m = chat.messages[i], wrap = el('div', 'edit-box'), ta = el('textarea'); ta.value = plainText(m); ta.setAttribute('aria-label', 'Edit your message');
  const row = el('div', 'btn-row'), cancel = el('button', 'btn'), send = el('button', 'btn btn-primary');
  cancel.type = send.type = 'button'; cancel.textContent = 'Cancel'; send.textContent = 'Send';
  row.append(cancel, send); wrap.append(ta, row); box.replaceWith(wrap); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  cancel.addEventListener('click', () => renderThread());
  const go = async () => {
    const text = ta.value.trim(); if (!text) return;
    const content = [...m.content.filter(b => b.fileName), { type: 'text', text }];
    branchAt(chat, i, [{ role: 'user', content }]); chat.updatedAt = Date.now(); saveChats();
    await runAssistant(chat);
  };
  send.addEventListener('click', go);
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } if (e.key === 'Escape') renderThread(); });
}
