// What a message, its chat and the settings were when the conversation drew them, as keys: ui/thread.js keeps what it
// drew of a message for as long as its keys stay the same. Nothing here touches the page, so Node can load and test it.
import { cutSpan } from '../core/cut.js';
import { canContinue } from '../chat/cutoff.js';

// A picture travels as base64 (content[].source.data, images[key].data) or as a data: URL (runs[key].imgs). Such a
// string over BIG characters stands in the key as its length and three parts of it, so that a chat of pictures does not
// hold each of them a second time; every other value is written whole, so that any change of a text the person reads
// shows. Two pictures can share those parts (the same length, the same start, middle and end): what the last key of the
// same message met is then compared whole (mem, below).
const BIG = 4096, PART = 64;
const brief = s => { const mid = Math.floor(s.length / 2); return '#' + s.length + ':' + s.slice(0, PART) + s.slice(mid - PART / 2, mid + PART / 2) + s.slice(-PART); };
const isBig = (k, v) => typeof v === 'string' && v.length > BIG && (k === 'data' || v.startsWith('data:'));
const replacer = (k, v) => (isBig(k, v) ? brief(v) : v);
// The large strings of a message in the order the key meets them, each with what it stood as: [[string, part], ...].
// One that is the string met there the last time (the same string in nearly every draw, so a comparison that ends at
// once) stands as it stood then; another with the same three parts gets a number of its own after them.
let another = 0;
function replacerWith(before, met) {
  let n = 0;
  return (k, v) => {
    if (!isBig(k, v)) return v;
    const was = before[n++];
    let part = was && was[0] === v ? was[1] : brief(v);
    if (was && was[0] !== v && was[1].startsWith(part)) part += '~' + (++another);
    met.push([v, part]);
    return part;
  };
}
// A key that matches nothing: what cannot be written out (a loop of objects) is drawn anew every time. It starts with #,
// which no other key does.
let never = 0;
const written = (head, value, use = replacer) => { try { return head + JSON.stringify(value, use); } catch { return '#' + (++never); } };

// The message m at place i, as it is drawn: its ids and buttons carry i (file-<chat>-<i>-<k>, msgdel-<chat>-<i>, the
// branch and edit of the closures), so another place is another key. A reply that is still being written gets no key
// (ui/thread.js draws it anew every time): its toJSON (chat/send.js keptAs) is not for the drawing. mem, when given, is
// what ui/thread.js keeps of this message from its last draw: mem.met, the large strings that key met, is read and
// put anew. It holds only strings the message held then, and goes with the element it was drawn with.
export function headKey(m, i, mem) {
  if (!mem) return written(i + '|', m);
  const met = [], key = written(i + '|', m, replacerWith(Array.isArray(mem.met) ? mem.met : [], met));
  mem.met = key.startsWith('#') ? null : met;
  return key;
}

// What the parts under the text of message i read of the messages around it: whether it is the last (Retry, Ask …
// instead, the notes about errors and cut-off replies, Continue), what its Delete would take (a question's: is its reply
// being written, has it other versions; core/cut.js cutSpan) and whether Continue stands under it (chat/cutoff.js
// canContinue, which reads the question before it).
export const tailKey = (chat, i) => JSON.stringify([i === chat.messages.length - 1, cutSpan(chat.messages, i), canContinue(chat, i)]);

// The chat as the drawing reads it: its title, labels, project, privacy, the real names of the mask (in the file lines of
// sandbox/tool.js), its computers, its plan and the rest. Left out: the messages (each has its own key), and what changes
// without anything on the screen changing: updatedAt, unread, the canvas (drawn beside the chat), and the marks of what
// was deleted (cut, written by every Delete message and its Undo), the short version of the chat that Save tokens keeps
// (brief, chat/router.js) and the names the mask read (namesSeen, features/mask.js). With those in the key, every Delete,
// every reply under Save tokens and every reading of the mask would draw the whole conversation.
export const chatKey = chat => {
  const { messages: _m, updatedAt: _u, unread: _n, canvas: _c, cut: _x, brief: _b, namesSeen: _s, ...rest } = chat;
  return written('', rest);
};

// The settings as the drawing reads them (prices, models, keys, the mask, environments, voice, looks, memory, ...), as
// their length and a hash: the text itself holds the keys and is not kept. Left out are four parts that are written while
// replies are made and that no drawing reads: what was spent (features/costs.js saves it after every reply), what Save
// tokens kept (saved), the efforts a model took (effortOk, chat/send.js) and the values the mask has seen (maskSeen).
let odd = 0;
export function settingsKey(s) {
  const { spend: _p, saved: _v, effortOk: _e, maskSeen: _m, ...rest } = s || {};
  let text;
  try { text = JSON.stringify(rest); } catch { return '0' + (++odd); }      // a length never starts with 0
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return String(text.length) + String(h >>> 0).padStart(10, '0');
}
