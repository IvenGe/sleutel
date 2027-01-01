// Questions in this chat: a line of the menu of the open chat (main.js puts it after Find in chat; the menu of another
// chat has none) that lists one's own questions in the chat, each on one line as the start of its text, numbered. A line
// closes the list and brings its question to the top of the conversation with the focus (ui/thread.js goToQuestion), as
// Alt+↑ and Alt+↓ go from one to the next. What it shows is what the conversation shows; nothing of it is stored,
// synced or sent.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { current, plainText } from '../core/chats.js';
import { openPanel } from './panel.js';
import { focusQuestion, goToQuestion } from './thread.js';

const SHOWN = 100;
// The start of a question as one line: its first SHOWN characters, with … when there is more. A question of files alone
// is named by its files.
function startOf(m) {
  const files = (Array.isArray(m.content) ? m.content : []).filter(b => b && b.fileName).map(b => b.fileName);
  const t = plainText(m).replace(/\s+/g, ' ').trim() || files.join(', ') || 'A question without text';
  return t.length > SHOWN ? t.slice(0, SHOWN).trimEnd() + '…' : t;
}
// The list icon is drawn 17 px wide elsewhere; in the menu of a chat it takes the 16 px of the other lines.
const ICON = I.list.replace('width="17" height="17"', 'width="16" height="16"');
export const questionsEntry = c => (c && c.id === app.currentId ? { label: 'Questions in this chat', icon: ICON, dialog: true, run: openQuestions } : null);
// One's own questions: the steps of a work plan (planStep) and the question of Continue (cont) stand in their place, but
// they are Sleutel's words, as Ctrl+Shift+E and Alt+↑ see them too. Each keeps the place of its message (i), by which its
// node is found in the conversation.
const isQuestion = m => !!m && m.role === 'user' && !m.planStep && !m.cont;
function openQuestions() {
  const c = current();
  if (!c) return;
  openPanel('Questions in this chat', body => {
    const asked = c.messages.map((m, i) => [m, i]).filter(([m]) => isQuestion(m));
    if (!asked.length) { const p = el('p', 'help'); p.textContent = 'No questions in this chat yet.'; body.appendChild(p); return; }
    const list = el('div', 'q-list');
    asked.forEach(([m, i], k) => {
      const b = el('button', 'q-line'); b.type = 'button'; b.textContent = `${k + 1}. ${startOf(m)}`;
      // The question stands at the place of its message in the conversation. The list closes first, so that the question
      // can take the focus; the panel gives the focus back to what opened it once it has closed, and the question takes it
      // again then.
      b.addEventListener('click', () => {
        const d = $('panel'), node = $('thread').children[i];
        if (node) d.addEventListener('close', () => { if (node.isConnected) focusQuestion(node); }, { once: true });
        d.close();
        if (node && app.currentId === c.id) goToQuestion(node);
      });
      list.appendChild(b);
    });
    body.appendChild(list);
  });
}
