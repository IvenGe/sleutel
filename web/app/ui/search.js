// Finding chats, on the screen: which text of a chat is searched, what a found chat shows in the list, and the box
// to set labels. The matching itself is in ui/find.js.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { answerOf } from '../core/chats.js';
import { ownText } from '../core/message.js';
import { saveChats } from '../core/save.js';
import { findChats, foldCache, labelsFrom, labelsOf, markHtml, noFilters } from './find.js';
import { renderList } from './sidebar.js';
import { openEditor } from './editor.js';
import { toast } from './toast.js';
import { openFind } from './findbar.js';

app.labelFilter = null; app.showArchived = false;
// The filters of the row under the search box (ui/sidebar.js filterRow): in this page only, as the label clicked is.
app.filters = noFilters();
// The folded text of every message searched, kept from one search to the next (ui/find.js foldCache), for the list and
// the palette of Ctrl+K alike: a key typed folds only the messages whose text changed. It is what was said in the chats,
// so it is forgotten at a lock, when chats are deleted and at a sign-out.
const folds = foldCache();
on('keys-emptied', () => folds.clear());
on('chats-deleted', () => folds.clear());
on('leaving', () => folds.clear());
// How many messages were folded since the page loaded (for the tests).
export const searchFolds = () => folds.folds;
// The search box looks in the title of a chat and in what was said: of a reply the answer itself, without its thinking;
// of a question what was typed and the texts pasted into it (core/message.js ownText), not the files attached.
export function searchChats(list, raw) { return findChats(list, raw, m => m.role === 'assistant' ? answerOf(m) : ownText(m), folds); }
export function decorateItem(row, c, found) {
  const link = row.querySelector('.chat-link'); if (!link) return row;
  const snip = found.snips.get(c.id);
  if (found.terms.length) { link.textContent = ''; const t = el('span', 'chat-title'); t.innerHTML = markHtml(c.title, found.terms); link.appendChild(t); }
  if (c.labels && c.labels.length) { const t = el('span', 'chat-tags'); t.textContent = c.labels.map(l => '#' + l).join(' '); link.appendChild(t); }
  if (snip) { link.classList.add('has-snip'); const s = el('span', 'chat-snip'); s.innerHTML = snip; link.appendChild(s); }
  if (c.archived && found.terms.length) link.title = c.title + ' (archived)';
  // A chat found by words opens at the first place they are said, marked (Find in this chat, ui/findbar.js), after the
  // click of ui/sidebar.js chatItem has opened it. The words are those the list was searched with, without #labels.
  if (found.terms.length) {
    const words = $('search').value.trim().split(/\s+/).filter(p => !p.startsWith('#')).join(' ');
    link.addEventListener('click', () => { if (app.currentId === c.id) openFind(words, { from: 'list' }); });
  }
  return row;
}
// News from the server can put a new copy of the chat in the list while the box is open: Save finds the chat again by
// its id, so that the labels go to the copy that is kept. A chat deleted meanwhile is not brought back.
export function editLabels(c) {
  const known = labelsOf(app.chats), id = c.id;
  openEditor({ title: 'Labels', saveLabel: 'Save labels', values: { labels: (c.labels || []).join(', ') },
    fields: [{ id: 'labels', label: `Labels for “${c.title.slice(0, 40)}”`, placeholder: 'work, servers, ideas', help: known.length ? `Separate with commas. In use: ${known.join(', ')}. Search with #label.` : 'Separate with commas. Click a label above the chat list to see only those chats, or search with #label.' }],
    onSave: v => {
      const now = app.chats.find(x => x.id === id);
      if (!now) { toast('This chat was deleted meanwhile'); return; }
      const l = labelsFrom(v.labels); if (l.length) now.labels = l; else delete now.labels;
      saveChats(); renderList();
    } });
}
