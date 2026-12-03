// Finding chats by what is typed in the search box: which chats match, in which order, where the words are marked,
// and how labels are read. Nothing here touches the page, so it is tested without one (test/unit/find.test.js).
import { esc } from '../core/dom.js';

// Lower case and without accents, so that "cafe" finds "Café".
export const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// The text as safe HTML, with every word that was looked for inside <mark>.
export function markHtml(text, terms) {
  const f = fold(text), hits = [];
  terms.forEach(t => { if (!t) return; let i = f.indexOf(t); while (i >= 0 && hits.length < 40) { hits.push([i, i + t.length]); i = f.indexOf(t, i + t.length); } });
  hits.sort((a, b) => a[0] - b[0]); let out = '', at = 0;
  for (const [s, e] of hits) { if (s < at) continue; out += esc(text.slice(at, s)) + '<mark>' + esc(text.slice(s, e)) + '</mark>'; at = e; }
  return out + esc(text.slice(at));
}
// What was typed: words to find in a chat (terms) and, written as #label, the start of labels it must have (tags).
export function parseQuery(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  return { tags: parts.filter(p => p.startsWith('#') && p.length > 1).map(p => fold(p.slice(1))), terms: parts.filter(p => !p.startsWith('#')).map(fold) };
}
const hasLabels = (c, tags) => tags.every(t => (c.labels || []).some(l => fold(l).startsWith(t)));
// A piece of the first message that holds a word the title lacks (or else the first word), with the words marked.
function snippet(texts, folded, title, terms) {
  const k = folded.findIndex(x => x.includes(terms.find(t => !title.includes(t)) || terms[0]));
  if (k < 0) return null;
  const i = folded[k].indexOf(terms.find(t => folded[k].includes(t))), s = Math.max(0, i - 40), piece = texts[k].slice(s, i + 110).replace(/\s+/g, ' ').trim();
  return (s ? '…' : '') + markHtml(piece, terms) + (i + 110 < texts[k].length ? '…' : '');
}
// All words in the title counts most; after that, how often the words are in the messages.
const scoreOf = (title, folded, terms) => (terms.every(t => title.includes(t)) ? 4 : 0)
  + terms.reduce((n, t) => n + folded.reduce((m, x) => m + (x.split(t).length - 1), 0), 0) / 50;
// The chats of list that match what was typed, best first, with a snippet per chat (snips: chat id -> HTML).
// textOf gives the text of a message that is searched. Without words to find, the newest chat comes first.
export function findChats(list, raw, textOf) {
  const { tags, terms } = parseQuery(raw);
  const snips = new Map(); let out = list.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  if (tags.length) out = out.filter(c => hasLabels(c, tags));
  if (terms.length) {
    const scored = [];
    for (const c of out) {
      const title = fold(c.title), texts = c.messages.map(m => textOf(m)), folded = texts.map(fold);
      if (!terms.every(t => title.includes(t) || folded.some(x => x.includes(t)))) continue;
      const snip = snippet(texts, folded, title, terms); if (snip !== null) snips.set(c.id, snip);
      scored.push({ c, score: scoreOf(title, folded, terms) });
    }
    out = scored.sort((a, b) => b.score - a.score || b.c.updatedAt - a.c.updatedAt).map(x => x.c);
  }
  return { list: out, terms, tags, snips };
}
// Which of the found chats the list shows, and under which headings. pool: the chats found, best first; searching:
// something was typed; labelFilter: the label that was clicked; inProject: the project whose chats are listed.
// Gives { list: the chats shown, archived: the archived chats among the found ones, groups: [[heading, chats], ...] }.
// A search shows archived chats between the others; without one they are a group of their own, shown when asked for.
export function groupChats(pool, { searching, labelFilter, showArchived, inProject }) {
  if (labelFilter) pool = pool.filter(c => (c.labels || []).includes(labelFilter));
  const archived = pool.filter(c => c.archived), list = searching ? pool : pool.filter(c => !c.archived);
  const groups = searching ? [[`${list.length} result${list.length === 1 ? '' : 's'}`, list]]
    : [['Pinned', list.filter(c => c.pinned)], [inProject ? `Chats in ${inProject.name}` : labelFilter ? `#${labelFilter}` : 'Chats', list.filter(c => !c.pinned)]];
  if (!searching && showArchived) groups.push(['Archived', archived]);
  return { list, archived, groups: groups.filter(([, items]) => items.length) };
}
// The labels typed in the Labels box: separated by commas, lower case, words joined with -, each once, twelve at most.
export const labelsFrom = text => [...new Set(text.split(/[,;]+/).map(x => x.trim().replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean))].slice(0, 12);
// Every label in use in these chats, each once, in the order they are met.
export const labelsOf = chats => [...new Set(chats.flatMap(c => c.labels || []))];
