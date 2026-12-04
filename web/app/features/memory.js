// Memory: what Sleutel remembers about this person between chats.
import { el, uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { openSettingsTab, refreshTab } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';

export const MEMORY_HINT = `Memory: when the user tells you a lasting fact about themselves, their work, their situation or their preferences that will help in future chats, or asks you to remember something, add at the very end of your reply a block like this:
\`\`\`memory
- one short fact per line, written about the user in the third person
\`\`\`
Only new and lasting facts; never passwords, keys, codes or one-off details; usually there is nothing to remember and then you add no block. When the user asks you to forget something, add a block \`\`\`forget with the facts to drop.`;
// A step of the system text of a reply (chat/turn.js): the model is told how to ask to remember something.
export const memoryHint = (turn, text) => S.memory.on && !turn.chat.private && !turn.planNote ? [text, MEMORY_HINT].join('\n\n') : text;
export function memoryFacts(chat) {
  if (!S.memory || !S.memory.on || !S.memory.items.length || (chat && chat.private)) return '';
  return `# What you remember about the user\nFrom earlier chats. Use it when it helps; don't recite it.\n${S.memory.items.map(x => '- ' + x.text).join('\n')}`;
}
const memNorm = t => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const MEM_BLOCK = /\n*```(memory|forget)[^\n]*\n([\s\S]*?)(?:```|$)\s*/g;
export const stripMemory = t => (t || '').replace(MEM_BLOCK, '\n').trimEnd();
export function memoryAfter(chat, msg) {
  const add = [], drop = [];
  (msg.content || []).forEach(b => {
    if (b.type !== 'text' || !b.text || !/```(memory|forget)/.test(b.text)) return;
    b.text = b.text.replace(MEM_BLOCK, (_, kind, body) => { body.split('\n').map(l => l.replace(/^\s*[-*•\d.)]+\s*/, '').trim()).filter(l => l.length > 2).forEach(l => (kind === 'memory' ? add : drop).push(l.slice(0, 300))); return '\n'; }).trimEnd();
  });
  if (chat.private || !S.memory.on || (!add.length && !drop.length)) return;
  const had = S.memory.items.length;
  drop.forEach(d => { const n = memNorm(d); S.memory.items = S.memory.items.filter(x => { const m = memNorm(x.text); return !(m.includes(n) || n.includes(m)); }); });
  const fresh = add.filter(a => { const n = memNorm(a); return n && !S.memory.items.some(x => memNorm(x.text) === n); });
  fresh.forEach(t => S.memory.items.push({ id: uid(), text: t, at: Date.now(), chat: chat.id }));
  if (S.memory.items.length > 300) S.memory.items.splice(0, S.memory.items.length - 300);
  const gone = had + fresh.length - S.memory.items.length;
  if (!fresh.length && !gone) return;
  msg.steps = msg.steps || [];
  msg.steps.push({ t: 'route', label: [fresh.length ? `Remembered ${fresh.length} thing${fresh.length > 1 ? 's' : ''}` : '', gone ? `forgot ${gone}` : ''].filter(Boolean).join(', ').replace(/^f/, c => fresh.length ? c : 'F'), reason: fresh.join('; ').slice(0, 200), done: true });
  saveSettings(); toast(fresh.length ? 'Saved to memory' : 'Removed from memory');
}
// A step at the end of a reply (chat/turn.js): what the model asked to remember is kept, and taken out of the reply.
export function rememberReply(turn) { try { memoryAfter(turn.chat, turn.msg); } catch {} }
function editMemory(x) {
  openEditor({ title: x ? 'Edit memory' : 'Add to memory', saveLabel: 'Save', values: x || {},
    fields: [{ id: 'text', label: 'What Sleutel should remember', type: 'textarea', placeholder: 'For example: Iven runs servers with Pterodactyl and Cloudflare.' }],
    onDelete: x ? () => { S.memory.items = S.memory.items.filter(y => y !== x); saveSettings(); toast('Forgotten'); } : null,
    onSave: v => { if (!v.text) return 'Write something to remember.'; if (x) { x.text = v.text; x.at = Date.now(); } else S.memory.items.push({ id: uid(), text: v.text, at: Date.now() }); saveSettings(); toast('Saved to memory'); } });
}
export function openMemoryMenu() { openSettingsTab('memory'); }
export function fillMemory(box) {
  box.textContent = '';
  const on = el('label', 'checkline'), cb = el('input'); cb.type = 'checkbox'; cb.checked = S.memory.on;
  cb.addEventListener('change', () => { S.memory.on = cb.checked; saveSettings(); });
  on.append(cb, document.createTextNode(' Use memory in new chats')); box.appendChild(on);
  const n = S.memory.items.length, h = el('div', 'set-sub'); h.textContent = n ? `Remembered (${n})` : 'Nothing remembered yet'; box.appendChild(h);
  if (!n) { const p = el('p', 'pn-note'); p.textContent = 'Tell Sleutel something about yourself or say "remember that…" in a chat, or add it here.'; box.appendChild(p); }
  S.memory.items.slice().reverse().forEach(x => {
    const row = el('div', 'pn-row mem-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), acts = el('div', 'pn-acts');
    b.textContent = x.text; s.textContent = new Date(x.at).toLocaleDateString(); main.append(b, s);
    acts.append(pbtn('Edit', () => editMemory(x)), pbtn('Delete', () => { S.memory.items = S.memory.items.filter(y => y !== x); saveSettings(); refreshTab(); toast('Forgotten'); }));
    row.append(main, acts); box.appendChild(row);
  });
  const foot = el('div', 'pn-foot'); foot.appendChild(pbtn('Add something to remember', () => editMemory(null), 'btn btn-primary'));
  if (n) foot.appendChild(pbtn('Forget everything', async () => { if (await confirmDialog('Forget everything?', `All ${n} memories are deleted, on every device.`, 'Forget everything')) { S.memory.items = []; saveSettings(); refreshTab(); toast('Memory cleared'); } }, 'btn btn-danger'));
  box.appendChild(foot);
}
