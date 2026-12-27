// A message that is too large for one request to the service is made smaller, so that it goes all the same, instead of
// failing with "too large": what was attached to earlier messages is left out first, then a PDF of this message goes as
// the text read from it on this device, and what is still too large goes in part. When the model can run commands, the
// files are on the computer (/workspace/data, sandbox/tool.js puts them there with the first command), and the model is
// told to read them there in parts. Only what is sent changes: the chat keeps every file as it was attached.
// Before that, one attached text longer than FIT.text goes in part in any request, however large the request is: its
// start and its end, the same in every request, so that the service's cache of the requests before still holds.
// A file kept on the Sleutel server (core/stored.js) is weighed by its size, and fetched only when it stays in the
// request (withBytes, after fitRequest) or when the text of one of this message is needed to make it fit.
import { isStored, sizeOfStored, STAND_IN } from '../core/stored-rules.js';
import { fetchedFor, heldBlock } from '../core/stored.js';
import { TEXT_OVER, TEXT_SEND } from '../ui/attachments.js';
import { pdfText, storedText } from '../features/mask.js';
import { runName } from '../features/python.js';

// limit: the most one request may hold, in characters of its JSON (Anthropic takes 32 MB; a site in between may take
// less, and its "413" asks for half of what was sent: chat/send.js). text: the most of one attached text a request
// carries (ui/attachments.js TEXT_SEND). Tests set smaller numbers.
export const FIT = { limit: 30e6, text: TEXT_SEND };
const ON_COMPUTER = 20e6;                 // the largest file a command puts on the computer (sandbox/tool.js FILES_MAX)
// A block cut for its length, and the block of the chat it was cut from: a later pass (this request made smaller, or at
// half the size after a 413) cuts that one, not the cut, and names its size and its place on the computer.
const WHOLE = new WeakMap();
const sizeOf = v => JSON.stringify(v).length;
const bytesOf = b => WHOLE.has(b) ? bytesOf(WHOLE.get(b)) : isStored(b) ? b.stored.size : b.source && typeof b.source.data === 'string' ? Math.floor(b.source.data.length * 0.75) : (b.text || '').length;
// What a block weighs in the request: a stored one what it will weigh with its bytes back, without fetching them.
const weigh = b => isStored(b) ? sizeOfStored(b) : sizeOf(b);
const mb = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;
const inner = t => String(t || '').replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>\s*$/, '');
const fileText = (name, note, text) => `<file name="${name}" note="${note}">\n${text}\n</file>`;
// The start and the end of a text, as much as keep characters, with a line in between that says what was left out, and
// why: the message was too large, or the file is too long (FIT.text). Each part ends where a line does near the cut
// (else a word): a row, a name or an address cut in two would read wrong, and half of one would go out unmasked under
// the privacy mask, which knows a value only whole. near: how far it looks, at most a tenth of the part.
const near = part => Math.min(2000, Math.max(1, Math.floor(part / 10)));
const endBefore = (t, at, n) => { for (const c of ['\n', ' ']) { const i = t.lastIndexOf(c, at); if (i >= 0 && at - i <= n) return i; } return at; };
const startAfter = (t, at, n) => { for (const c of ['\n', ' ']) { const i = t.indexOf(c, at - 1); if (i >= 0 && i + 1 - at <= n) return i + 1; } return at; };
function cut(text, keep, rest, why = 'the message was too large to send whole') {
  if (text.length <= keep) return text;
  const h = Math.floor(keep * 0.6), tail = Math.max(0, keep - h);
  const head = endBefore(text, h, near(h)), from = Math.max(head, tail ? startAfter(text, text.length - tail, near(tail)) : text.length), left = from - head;
  return `${text.slice(0, head)}\n\n[… ${left.toLocaleString('en')} character${left === 1 ? '' : 's'} left out here: ${why}. ${rest}]\n\n${text.slice(from)}`;
}
const join = names => names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
// An attached text longer than FIT.text, as it goes: its start and its end, and where the whole of it is on the computer
// when it is there (sandbox/tool.js puts the attached files there; features/python.js runFiles gives it whole). null for
// any other block: a reference to a file on the Sleutel server (cut once it is back), a file the services cannot read, a
// web page, a block already cut, and a text at most TEXT_OVER longer (the line that says what was left out would cost
// about as much as the cut saves).
function capped(b, computer) {
  if (!b || !b.fileName || b.web || b.type !== 'text' || typeof b.text !== 'string' || b.text.length <= FIT.text + TEXT_OVER || isStored(b) || WHOLE.has(b) || STAND_IN.test(b.text)) return null;
  const text = inner(b.text);
  if (text.length <= FIT.text + TEXT_OVER) return null;
  const there = computer && bytesOf(b) <= ON_COMPUTER ? '/workspace/data/' + runName(b) : '';
  const block = { type: 'text', fileName: b.fileName, text: fileText(b.fileName, there ? 'only part of the file: the whole file is on the computer' : 'only part of the file: it is too long to send whole',
    cut(text, FIT.text, there ? `The whole file is on the computer at ${there}: read the rest there with commands.` : 'Tell the user that only the start and the end of the file were sent.', 'the file is too long to send whole')) };
  WHOLE.set(block, b);
  return block;
}

// sendChat: { messages } as it would be sent. computer: the model can run commands on the computer, where the attached
// files are. masked: the privacy mask is on (a picture or a PDF that was not read as text does not go to the computer).
// Gives { chat, size, note, said }: the messages to send, the size of their JSON, what was changed, in words ('' when it
// fitted as it was), and the same by kind for mergeSaid. signal stops the fetch of a file kept on the Sleutel server.
export async function fitRequest(sendChat, { limit = FIT.limit, computer = false, masked = false, signal } = {}) {
  const msgs = sendChat.messages.map(m => Array.isArray(m.content) ? { ...m, content: m.content.slice() } : m);
  const said = { old: [], text: [], computer: [], part: [], out: [], long: [], blank: [] };
  // Every attached text that is too long to send whole, in every message, whatever the size of the request.
  msgs.forEach((m, mi) => m.role === 'user' && Array.isArray(m.content) && m.content.forEach((b, bi) => {
    const c = capped(b, computer);
    if (c) { m.content[bi] = c; said.long.push({ name: b.fileName, at: `${mi}:${bi}` }); }
  }));
  let size = sizeOf(msgs);
  msgs.forEach(m => m.role === 'user' && Array.isArray(m.content) && m.content.forEach(b => { if (isStored(b)) size += weigh(b) - sizeOf(b); }));
  if (size <= limit) return said.long.length ? { chat: { ...sendChat, messages: msgs }, size, note: noteOf(said), said } : { chat: sendChat, size, note: '', said: null };
  const last = msgs.map(m => m.role).lastIndexOf('user'), items = [];
  msgs.forEach((m, mi) => m.role === 'user' && Array.isArray(m.content) && m.content.forEach((b, bi) => {
    if (b && b.fileName && !b.web) items.push({ mi, bi, b, size: weigh(b), old: mi !== last });
  }));
  // What came with earlier messages first, then what comes with this one; the largest first.
  items.sort((x, y) => (y.old - x.old) || (y.size - x.size));
  const at = it => ({ name: it.b.fileName, at: `${it.mi}:${it.bi}` });
  const put = (it, block) => { msgs[it.mi].content[it.bi] = block; size += sizeOf(block) - it.size; it.size = sizeOf(block); };
  for (const it of items) {
    if (size <= limit) break;
    // A file of this message kept on the server is fetched: its text may be what still goes, and no longer than FIT.text.
    if (isStored(it.b) && !it.old) {
      put(it, it.b = (masked && heldBlock(it.b)) || await fetchedFor(it.b, signal));
      const c = capped(it.b, computer); if (c) { put(it, it.b = c); said.long.push(at(it)); }
      if (size <= limit) continue;
    }
    // Only a file of an earlier message is still a reference here: it is not fetched, and the text of a PDF of it is the
    // one this page read before, if any. A text cut for its length is cut again from the whole of it.
    const b = WHOLE.get(it.b) || it.b, name = b.fileName, stored = isStored(b), pdf = (stored ? b.stored.kind : b.type) === 'document';
    let text = !stored && b.type === 'text' ? inner(b.text) : '', noReader = false;
    if (pdf) { try { text = stored ? storedText(b) || '' : await pdfText(b); } catch (e) { text = ''; noReader = !!(e && e.pdfReader); } }
    text = text && text.replace(/--- page \d+ ---/g, '').trim() ? text : '';
    // Where the file is on the computer, when it is (sandbox/tool.js puts the attached files there, stored ones too): a
    // PDF read as text goes there as "<name>.txt" under the mask, which keeps pictures and files that are no text out.
    const there = computer && bytesOf(b) <= ON_COMPUTER && (stored ? !masked || b.stored.kind === 'text' || (pdf && text) : b.type === 'text' || !masked || (pdf && text))
      ? '/workspace/data/' + runName(pdf && masked ? { fileName: name + '.txt' } : b) : '';
    const atComputer = there ? ` The whole file is on the computer at ${there}: read it there in parts with commands (for example wc, head, sed -n '200,400p' or grep).` : '';
    if (it.old) {
      put(it, { type: 'text', fileName: name, text: `[${name} (${mb(bytesOf(b))}), attached to an earlier message, is left out of this request to keep it small enough to send.${atComputer}]` });
      said.old.push(at(it)); continue;
    }
    if (pdf && text) {
      put(it, { type: 'text', fileName: name, text: fileText(name, 'text read from the PDF on this device: the PDF itself was too large to send', text) });
      said.text.push(at(it));
      if (size <= limit) continue;
    }
    if (text) {
      // As much of the text as still fits next to the rest of the message, its start and its end. In the JSON of the
      // request a text takes more room than its characters (a line break is two), so the room is in characters of it.
      const grows = sizeOf(text) / Math.max(1, text.length), room = Math.max(2000, Math.floor((limit - (size - it.size) - 4000) / grows));
      put(it, { type: 'text', fileName: name, text: fileText(name, there ? 'only part of the file: the whole file is on the computer' : 'only part of the file: it was too large to send whole',
        cut(text, room, there ? `The whole file is on the computer at ${there}: read the rest there with commands.` : 'Tell the user that only the start and the end of the file were sent.')) });
      (there ? said.computer : said.part).push(at(it)); continue;
    }
    // A PDF of which no text could be read here (a scan, or pictures only) goes as nothing: the model and the step say
    // why, as leaving other files out would not make it go when it is too large by itself. The reader of this device not
    // loaded (its site not reached) is another reason, which a try later may not have.
    const why = it.size > limit ? 'the PDF itself is too large to send' : 'the message was too large to send with it';
    if (pdf && !noReader) {
      put(it, { type: 'text', fileName: name, text: `[The PDF ${name} (${mb(bytesOf(b))}) is left out: no text could be read from it on this device (a scan, or pictures only), and ${why}.${atComputer}]` });
      said.blank.push(at(it)); continue;
    }
    if (pdf) {
      put(it, { type: 'text', fileName: name, text: `[The PDF ${name} (${mb(bytesOf(b))}) is left out: the PDF reader of this device could not be loaded to read its text, and ${why}.${atComputer}]` });
      said.out.push(at(it)); continue;
    }
    put(it, { type: 'text', fileName: name, text: `[${b.type === 'image' ? 'The picture' : 'The file'} ${name} (${mb(bytesOf(b))}) is left out: the message was too large to send with it.${atComputer}]` });
    said.out.push(at(it));
  }
  return { chat: { ...sendChat, messages: msgs }, size, note: noteOf(said), said };
}

// What fitRequest changed, by kind ({ old, text, computer, part, out, long, blank }: for each file its name and its place
// in the request), in the words of the step. long: cut for its length (FIT.text), said with what went in part; a file the
// size of the request changed again is said once, by what that did. blank: a PDF left out as no text could be read from it.
export function noteOf(said) {
  const n = k => (said && said[k]) || [], names = k => n(k).map(x => x.name), one = k => n(k).length === 1;
  const other = new Set(['old', 'text', 'computer', 'part', 'out', 'blank'].flatMap(k => n(k).map(x => x.at)));
  const part = [...n('part'), ...n('long').filter(x => !other.has(x.at))];
  return [n('old').length ? `${n('old').length} file${one('old') ? '' : 's'} of earlier messages left out` : '',
    n('text').length ? `${join(names('text'))} sent as the text read from ${one('text') ? 'it' : 'them'}` : '',
    n('computer').length ? `${join(names('computer'))} on the computer, with ${one('computer') ? 'its' : 'their'} start and end in the message` : '',
    part.length ? `${join(part.map(x => x.name))} sent in part, ${part.length === 1 ? 'its' : 'their'} start and end` : '',
    n('out').length ? `${join(names('out'))} left out` : '',
    n('blank').length ? `${join(names('blank'))} left out: no text could be read from ${one('blank') ? 'it' : 'them'}` : ''].filter(Boolean).join(', ');
}
// A request made to fit more than once (again when the files kept on the Sleutel server are back, again on a 413) says
// each file once: what the passes changed, joined by the place of each file in the request.
export function mergeSaid(a, b) {
  const out = {};
  for (const k of ['old', 'text', 'computer', 'part', 'out', 'long', 'blank']) {
    const seen = new Set();
    out[k] = [...((a && a[k]) || []), ...((b && b[k]) || [])].filter(x => !seen.has(x.at) && seen.add(x.at));
  }
  return out;
}
