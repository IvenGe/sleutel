// Finding chats: search, labels and the archive.
import { el, esc } from '../core/dom.js';
import { app } from '../core/app.js';
import { answerOf, plainText } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { renderList } from './sidebar.js';
import { openEditor } from './editor.js';

app.labelFilter = null; app.showArchived = false;
const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
function markHtml(text, terms) {
  const f = fold(text), hits = [];
  terms.forEach(t => { if (!t) return; let i = f.indexOf(t); while (i >= 0 && hits.length < 40) { hits.push([i, i + t.length]); i = f.indexOf(t, i + t.length); } });
  hits.sort((a, b) => a[0] - b[0]); let out = '', at = 0;
  for (const [s, e] of hits) { if (s < at) continue; out += esc(text.slice(at, s)) + '<mark>' + esc(text.slice(s, e)) + '</mark>'; at = e; }
  return out + esc(text.slice(at));
}
export function searchChats(list, raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  const tags = parts.filter(p => p.startsWith('#') && p.length > 1).map(p => fold(p.slice(1))), terms = parts.filter(p => !p.startsWith('#')).map(fold);
  const snips = new Map(); let out = list.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  if (tags.length) out = out.filter(c => tags.every(t => (c.labels || []).some(l => fold(l).startsWith(t))));
  if (terms.length) {
    const scored = [];
    for (const c of out) {
      const title = fold(c.title), texts = c.messages.map(m => m.role === 'assistant' ? answerOf(m) : plainText(m)), folded = texts.map(fold);
      if (!terms.every(t => title.includes(t) || folded.some(x => x.includes(t)))) continue;
      const inTitle = terms.every(t => title.includes(t));
      const k = folded.findIndex(x => x.includes(terms.find(t => !title.includes(t)) || terms[0]));
      if (k >= 0) { const i = folded[k].indexOf(terms.find(t => folded[k].includes(t))), s = Math.max(0, i - 40), raw2 = texts[k].slice(s, i + 110).replace(/\s+/g, ' ').trim(); snips.set(c.id, (s ? '…' : '') + markHtml(raw2, terms) + (i + 110 < texts[k].length ? '…' : '')); }
      scored.push({ c, score: (inTitle ? 4 : 0) + terms.reduce((n, t) => n + folded.reduce((m, x) => m + (x.split(t).length - 1), 0), 0) / 50 });
    }
    out = scored.sort((a, b) => b.score - a.score || b.c.updatedAt - a.c.updatedAt).map(x => x.c);
  }
  return { list: out, terms, tags, snips };
}
export function decorateItem(row, c, found) {
  const link = row.querySelector('.chat-link'); if (!link) return row;
  const snip = found.snips.get(c.id);
  if (found.terms.length) { link.textContent = ''; const t = el('span', 'chat-title'); t.innerHTML = markHtml(c.title, found.terms); link.appendChild(t); }
  if (c.labels && c.labels.length) { const t = el('span', 'chat-tags'); t.textContent = c.labels.map(l => '#' + l).join(' '); link.appendChild(t); }
  if (snip) { link.classList.add('has-snip'); const s = el('span', 'chat-snip'); s.innerHTML = snip; link.appendChild(s); }
  if (c.archived && found.terms.length) link.title = c.title + ' (archived)';
  return row;
}
export function editLabels(c) {
  const known = [...new Set(app.chats.flatMap(x => x.labels || []))];
  openEditor({ title: 'Labels', saveLabel: 'Save labels', values: { labels: (c.labels || []).join(', ') },
    fields: [{ id: 'labels', label: `Labels for “${c.title.slice(0, 40)}”`, placeholder: 'work, servers, ideas', help: known.length ? `Separate with commas. In use: ${known.join(', ')}. Search with #label.` : 'Separate with commas. Click a label above the chat list to see only those chats, or search with #label.' }],
    onSave: v => { const l = [...new Set(v.labels.split(/[,;]+/).map(x => x.trim().replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean))].slice(0, 12); if (l.length) c.labels = l; else delete c.labels; saveChats(); renderList(); } });
}
