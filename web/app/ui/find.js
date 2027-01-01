// Finding chats by what is typed in the search box: which chats match, in which order, where the words are marked,
// how labels are read and what the filters under the box let through; and where words are in a text, for Find in a
// chat. Nothing here touches the page, so it is tested without one (test/unit/find.test.js).
import { esc } from '../core/dom.js';

// Lower case and without accents, so that "cafe" finds "Café". A Greek word ends in ς where a letter folded on its own
// (foldPlaces) gives σ, so ς counts as σ: else the word is found, but not marked.
export const fold = t => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ς/g, 'σ');
// The text folded one character at a time, with for each folded character where the character that gave it starts
// (from) and ends (to) in the text. Folding changes the length: a Korean syllable falls apart into its letters and an
// accent written as a character of its own goes. So a place found in the folded text is moved back to the text this way.
function foldPlaces(text) {
  let f = ''; const from = [], to = [];
  for (let p = 0; p < text.length;) {
    const c = text.charCodeAt(p), ch = c < 128 ? text[p] : String.fromCodePoint(text.codePointAt(p)), part = c < 128 ? ch.toLowerCase() : fold(ch), q = p + ch.length;
    if (!part) for (let j = to.length - 1; j >= 0 && to[j] === p; j--) to[j] = q;   // an accent on its own belongs to the letter before it
    for (let k = 0; k < part.length; k++) { from.push(p); to.push(q); }
    f += part; p = q;
  }
  return { f, from, to };
}
// Where in the text the character starts that gave folded character i (a place in fold(text)).
function placeOf(text, i) {
  let n = 0, p = 0;
  while (p < text.length) {
    const c = text.charCodeAt(p), ch = c < 128 ? '' : String.fromCodePoint(text.codePointAt(p)), w = c < 128 ? 1 : fold(ch).length;
    if (n + w > i) return p;
    n += w; p += c < 128 ? 1 : ch.length;
  }
  return p;
}
// The text as safe HTML, with every word that was looked for inside <mark>.
export function markHtml(text, terms) {
  text = String(text ?? '');
  const { f, from, to } = foldPlaces(text), hits = [];
  terms.forEach(t => { if (!t) return; let i = f.indexOf(t); while (i >= 0 && hits.length < 40) { hits.push([from[i], to[i + t.length - 1]]); i = f.indexOf(t, i + t.length); } });
  hits.sort((a, b) => a[0] - b[0]); let out = '', at = 0;
  for (const [s, e] of hits) { if (s < at) continue; out += esc(text.slice(at, s)) + '<mark>' + esc(text.slice(s, e)) + '</mark>'; at = e; }
  return out + esc(text.slice(at));
}
// The places of the words that were looked for in a text, as [start, end] in the text as written, in reading order and
// at most max: Find in a chat (ui/findbar.js) marks them in the text nodes of the page. The words are walked side by
// side from the left, each found again after its last place (as markHtml does), so that the first max come out without
// finding every place of every word first; of two places that overlap the first stays, and of two that start at the
// same letter the longer one.
export function hitsIn(text, terms, max = Infinity) {
  const words = [...new Set((terms || []).filter(Boolean))];
  if (!words.length || !(max > 0)) return [];
  text = String(text ?? '');
  const { f, from, to } = foldPlaces(text), next = words.map(t => f.indexOf(t)), out = [];
  let end = 0;
  while (out.length < max) {
    let k = -1;
    for (let j = 0; j < words.length; j++) if (next[j] >= 0 && (k < 0 || next[j] < next[k] || (next[j] === next[k] && words[j].length > words[k].length))) k = j;
    if (k < 0) break;
    const t = words[k], i = next[k], s = from[i];
    if (s >= end) { end = to[i + t.length - 1]; out.push([s, end]); }
    next[k] = f.indexOf(t, i + t.length);
  }
  return out;
}
// What was typed: words to find in a chat (terms) and, written as #label, the start of labels it must have (tags).
export function parseQuery(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  return { tags: parts.filter(p => p.startsWith('#') && p.length > 1).map(p => fold(p.slice(1))), terms: parts.filter(p => !p.startsWith('#')).map(fold) };
}
const hasLabels = (c, tags) => tags.every(t => (c.labels || []).some(l => fold(l).startsWith(t)));
// An accent written as a character of its own, or the second half of a character outside the common range: a piece of
// text is not cut right before one.
const loose = ch => /[\p{M}\uDC00-\uDFFF]/u.test(ch || '');
// A piece of the first message that holds a word the title lacks (or else the first word), with the words marked.
function snippet(texts, folded, title, terms) {
  const k = folded.findIndex(x => x.includes(terms.find(t => !title.includes(t)) || terms[0]));
  if (k < 0) return null;
  const text = texts[k], i = placeOf(text, folded[k].indexOf(terms.find(t => folded[k].includes(t))));
  let s = Math.max(0, i - 40), e = i + 110;
  while (s > 0 && loose(text[s])) s--;
  while (e < text.length && loose(text[e])) e++;
  return (s ? '…' : '') + markHtml(text.slice(s, e).replace(/\s+/g, ' ').trim(), terms) + (e < text.length ? '…' : '');
}
// How often word t is in x, counted as x.split(t) counts it: each search goes on after the word it found, so that 'aaa'
// is once in 'aaaa'. indexOf makes no array of the pieces, which split made for every message at every key. A word that
// folds to nothing (an accent typed on its own: parseQuery keeps it) keeps the count split gave it, since the loop
// would not move on.
function countOf(x, t) {
  if (!t) return x.split('').length - 1;
  let n = 0;
  for (let i = x.indexOf(t); i >= 0; i = x.indexOf(t, i + t.length)) n++;
  return n;
}
// All words in the title counts most; after that, how often the words are in the messages.
const scoreOf = (title, folded, terms) => (terms.every(t => title.includes(t)) ? 4 : 0)
  + terms.reduce((n, t) => n + folded.reduce((m, x) => m + countOf(x, t), 0), 0) / 50;
// The folded texts of the messages, kept from one search to the next, so that a key typed folds only what changed: the
// folding (lower case, the accents taken off) of every message at every key is what made a large account slow. Kept
// per message object (a WeakMap, so a message that is gone takes its fold along), with the text it was folded from:
// a fold is used only while textOf gives that same text again (a string compare), so a change is never missed. Not by
// id and updatedAt: a version switch, Delete message and its Undo, a Python result and a merge that keeps the larger
// updatedAt change what a message says without a new updatedAt. Something that is no object is folded every time.
// folds counts the folds made (for the tests); clear() forgets every fold (ui/search.js: at a lock, when chats are
// deleted and at a sign-out).
export function foldCache() {
  let kept = new WeakMap();
  const cache = {
    folds: 0,
    of(m, text) {
      if (m === null || typeof m !== 'object') { cache.folds++; return fold(text); }
      const had = kept.get(m);
      if (had && had[0] === text) return had[1];
      const f = fold(text); cache.folds++; kept.set(m, [text, f]);
      return f;
    },
    clear() { kept = new WeakMap(); },
  };
  return cache;
}
// The chats of list that match what was typed, best first, with a snippet per chat (snips: chat id -> HTML).
// textOf gives the text of a message that is searched; cache (foldCache) keeps their folds between searches. Titles are
// folded each time: they are short. Without words to find, the newest chat comes first.
export function findChats(list, raw, textOf, cache = null) {
  const { tags, terms } = parseQuery(raw);
  const snips = new Map(); let out = list.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  if (tags.length) out = out.filter(c => hasLabels(c, tags));
  if (terms.length) {
    const scored = [], folding = cache ? (m, t) => cache.of(m, t) : (m, t) => fold(t);
    for (const c of out) {
      const title = fold(c.title), texts = c.messages.map(m => textOf(m)), folded = c.messages.map((m, i) => folding(m, texts[i]));
      if (!terms.every(t => title.includes(t) || folded.some(x => x.includes(t)))) continue;
      const snip = snippet(texts, folded, title, terms); if (snip !== null) snips.set(c.id, snip);
      scored.push({ c, score: scoreOf(title, folded, terms) });
    }
    out = scored.sort((a, b) => b.score - a.score || b.c.updatedAt - a.c.updatedAt).map(x => x.c);
  }
  return { list: out, terms, tags, snips };
}
// The filters of the row under the search box (ui/sidebar.js): { files, archived, since }. files: only chats with an
// attached file; archived: only archived chats; since: only chats used in the past week, month or year ('' for any
// time). They are kept in this page only (app.filters), so a new one each time: changing one leaves the next as it is.
export const noFilters = () => ({ files: false, archived: false, since: '' });
const SINCE_DAYS = { week: 7, month: 30, year: 365 }, DAY = 864e5;
export const filtersOn = f => !!f && !!(f.files || f.archived || SINCE_DAYS[f.since]);
// A file is a block with a fileName (ui/message-parts.js questionFiles shows those), also one kept on the server or
// shortened away: its name stays. Only the versions the chat shows count (chat.messages): the other versions of an
// answer are not what the person sees in it.
const hasFiles = c => (c.messages || []).some(m => !!m && Array.isArray(m.content) && m.content.some(b => !!b && typeof b === 'object' && !!b.fileName));
// The chats of list that every filter that is on lets through, in the same order; the list given is left as it was.
// since counts back from now by when a chat was last used (updatedAt): a chat without one is in no time.
export function filterChats(list, f, now) {
  const days = f ? SINCE_DAYS[f.since] : 0, from = days ? now - days * DAY : 0;
  return list.filter(c => !(f && f.files && !hasFiles(c)) && !(f && f.archived && !c.archived) && !(days && !(c.updatedAt >= from)));
}
// The date groups of the general list: the heading of a chat last used at time t (ms), seen at now, and where that
// group stands (smaller first). Days are counted between local midnights, never in 24-hour windows, so that a chat of
// 23:59 is Yesterday a minute after midnight and a day of 23 or 25 hours (the clocks changing) counts as one day. A time
// ahead of now (a clock that ran ahead) is Today; a chat 31 days back or more is in the group of its month, newest
// first; one without a time that can be read is Older, last.
const dayOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
// The name of a month ('November 2026') from one formatter, made once: toLocaleDateString with options makes a new one
// at every call, which for every chat of a long list made the list three times slower to draw. It reads the middle of
// the month in UTC, so that its name is that of the month asked whatever zone this device is in, also when it changes.
const MONTH = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthName = d => MONTH.format(Date.UTC(d.getFullYear(), d.getMonth(), 15));
function dateGroup(t, now) {
  const d = new Date(typeof t === 'number' ? t : NaN);
  if (!Number.isFinite(d.getTime())) return ['Older', Infinity];
  const n = new Date(now), days = Math.round((dayOf(n) - dayOf(d)) / DAY);
  if (days <= 0) return ['Today', 0];
  if (days === 1) return ['Yesterday', 1];
  if (days <= 7) return ['Previous 7 days', 2];
  if (days <= 30) return ['Previous 30 days', 3];
  const back = (n.getFullYear() - d.getFullYear()) * 12 + n.getMonth() - d.getMonth();
  return [monthName(d), 4 + back];
}
// The chats in their date groups, the groups in their order and the chats of a group in the order they came.
function byDate(chats, now) {
  const groups = new Map();
  for (const c of chats) {
    const [name, at] = dateGroup(c.updatedAt, now);
    if (!groups.has(name)) groups.set(name, { at, items: [] });
    groups.get(name).items.push(c);
  }
  return [...groups].sort((a, b) => a[1].at - b[1].at).map(([name, g]) => [name, g.items]);
}
// Which of the found chats the list shows, and under which headings. pool: the chats found, best first; searching:
// something was typed, or a filter is on; labelFilter: the label that was clicked; inProject: the project whose chats are
// listed (a search in it says so in its heading: "1 result in Garden"); onlyArchived: the Archived filter, which keeps
// only the archived chats, in the one group of a search; now: the time it is (ms), by which the general list is put in
// date groups (Today, Yesterday, ..., a month, Older); without it that list is one group, Chats.
// Gives { list: the chats shown, archived: the archived chats among the found ones, groups: [[heading, chats], ...] }.
// A search shows archived chats between the others; without one they are a group of their own, shown when asked for.
// Only the general list has date groups: a search, a label and a project keep one group, under the heading that says
// what it shows (the chats of a project are few). Nothing is kept of the groups: they are drawn from updatedAt each time.
export function groupChats(pool, { searching, labelFilter, showArchived, inProject, onlyArchived, now }) {
  if (labelFilter) pool = pool.filter(c => (c.labels || []).includes(labelFilter));
  if (onlyArchived) { pool = pool.filter(c => c.archived); searching = true; }
  const archived = pool.filter(c => c.archived), list = searching ? pool : pool.filter(c => !c.archived);
  const rest = searching ? [] : list.filter(c => !c.pinned), general = !inProject && !labelFilter && Number.isFinite(now);
  const groups = searching ? [[`${list.length} result${list.length === 1 ? '' : 's'}${inProject ? ` in ${inProject.name}` : ''}`, list]]
    : [['Pinned', list.filter(c => c.pinned)], ...(general ? byDate(rest, now) : [[inProject ? `Chats in ${inProject.name}` : labelFilter ? `#${labelFilter}` : 'Chats', rest]])];
  if (!searching && showArchived) groups.push(['Archived', archived]);
  return { list, archived, groups: groups.filter(([, items]) => items.length) };
}
// The labels typed in the Labels box: separated by commas, lower case, words joined with -, each once, twelve at most.
export const labelsFrom = text => [...new Set(text.split(/[,;]+/).map(x => x.trim().replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean))].slice(0, 12);
// Every label in use in these chats, each once, in the order they are met.
export const labelsOf = chats => [...new Set(chats.flatMap(c => c.labels || []))];
