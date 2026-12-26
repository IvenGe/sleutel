// One message of a chat deleted (ui/message-delete.js): what goes, the chat without it with a mark of each message that
// went in chat.cut (core/sync-rules.js cutMark, which a merge with a copy that still holds it reads), and the Undo of it.
// Only the rules are here: nothing paints, saves or sends, and nothing given is changed (test/unit/cut.test.js).
import { canon, cutMark } from './sync-rules.js';

// At most this many marks are kept in chat.cut; the oldest go first.
export const CUT_MAX = 1000;
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
// As chat/versions.js has it (core does not import from chat): a message without its versions.
const stripV = ({ versions: _v, vi: _i, ...rest }) => rest;
const hasVersions = m => Array.isArray(m.versions) && m.versions.length > 1;

// What Delete takes at place i of messages: under a question that question and the replies after it, up to the next
// question; under a reply that reply. {from, to} (to not included), or why it cannot: 'pending' a message of it is being
// written, 'versions' a message of it has other versions (the switch under it shows them, and which of them would go is
// not clear), 'none' there is no message at i.
export function cutSpan(messages, i) {
  if (!Array.isArray(messages) || !Number.isInteger(i) || i < 0 || i >= messages.length || !isObj(messages[i])) return { why: 'none' };
  let to = i + 1;
  if (messages[i].role === 'user') while (to < messages.length && !(isObj(messages[to]) && messages[to].role === 'user')) to++;
  const span = messages.slice(i, to);
  if (span.some(m => !isObj(m))) return { why: 'none' };
  if (span.some(m => m.pending)) return { why: 'pending' };
  if (span.some(hasVersions)) return { why: 'versions' };
  return { from: i, to };
}

// The chat with the span at i taken out: {messages, cut, from, removed, marks, was}, or {why} as cutSpan says. marks: one
// for each message that went, with the message before it, counted against the marks the chat had (below); cut: the
// marks the chat had and these, each once, at most CUT_MAX (the oldest go). An earlier message with versions keeps a
// copy of the tail it shows (chat/versions.js), brought up to date only when the person switches away: that copy is
// brought up to the messages as they are now, so that none keeps what went. was: the messages and cut as they were,
// for Undo (uncut).
export function cutChat(chat, i) {
  if (!isObj(chat)) return { why: 'none' };
  const list = Array.isArray(chat.messages) ? chat.messages : [], span = cutSpan(list, i);
  if (span.why) return { why: span.why };
  const { from, to } = span, removed = list.slice(from, to);
  const marks = removed.map((m, k) => cutMark(list[from + k - 1], m));
  const messages = [...list.slice(0, from), ...list.slice(to)];
  // From the last one before the span to the first, so that the tail of an earlier one holds the later ones as they are now.
  for (let e = from - 1; e >= 0; e--) {
    const m = messages[e];
    if (!isObj(m) || !Array.isArray(m.versions) || !m.versions.length) continue;
    const vi = Number.isInteger(m.vi) && m.vi >= 0 && m.vi < m.versions.length ? m.vi : m.versions.length - 1;
    const versions = m.versions.slice();
    versions[vi] = messages.slice(e).map((x, k) => (k === 0 ? stripV(x) : x));
    messages[e] = { ...m, versions, vi };
  }
  // Two messages that mark alike (the very same text after the very same message: 'continue' twice, a question asked
  // again after its reply failed) are counted, 'p.s', 'p.s~2', 'p.s~3' (core/sync-rules.js reads the count): a merge
  // then takes from the other copy as many of them as went here, not every message that reads the same. Each takes the
  // first of those names the cut does not hold (one that went past CUT_MAX is free again).
  const had = Array.isArray(chat.cut) ? chat.cut : [], seen = new Set(), all = [];
  for (const x of had) if (!seen.has(x)) { seen.add(x); all.push(x); }
  const named = marks.map(x => { let name = x; for (let n = 2; seen.has(name); n++) name = x + '~' + n; seen.add(name); all.push(name); return name; });
  return { messages, cut: all.slice(-CUT_MAX), from, removed, marks: named, was: { messages: chat.messages, cut: chat.cut } };
}

// Undo of cutChat's x: the messages and cut the chat had (x.was), while the chat is still what the delete left (read as
// it travels: a copy saved and read again is the same); null once it is not (a question sent meanwhile, a reply retried,
// another delete), and then the delete stands.
export function uncut(chat, x) {
  if (!isObj(chat) || !isObj(x) || !isObj(x.was)) return null;
  if (canon(chat.messages) !== canon(x.messages) || canon(chat.cut) !== canon(x.cut)) return null;
  return { messages: x.was.messages, cut: x.was.cut };
}
