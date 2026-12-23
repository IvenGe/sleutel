// A message that is too large for one request to the service is made smaller, so that it goes all the same, instead of
// failing with "too large": what was attached to earlier messages is left out first, then a PDF of this message goes as
// the text read from it on this device, and what is still too large goes in part. When the model can run commands, the
// files are on the computer (/workspace/data, sandbox/tool.js puts them there with the first command), and the model is
// told to read them there in parts. Only what is sent changes: the chat keeps every file as it was attached.
// A file kept on the Sleutel server (core/stored.js) is weighed by its size, and fetched only when it stays in the
// request (withBytes, after fitRequest) or when the text of one of this message is needed to make it fit.
import { isStored, sizeOfStored } from '../core/stored-rules.js';
import { fetchedFor, heldBlock } from '../core/stored.js';
import { pdfText, storedText } from '../features/mask.js';
import { runName } from '../features/python.js';

// The most one request may hold, in characters of its JSON (Anthropic takes 32 MB; a site in between may take less, and
// its "413" asks for half of what was sent: chat/send.js). Tests set a smaller limit.
export const FIT = { limit: 30e6 };
const ON_COMPUTER = 20e6;                 // the largest file a command puts on the computer (sandbox/tool.js FILES_MAX)
const sizeOf = v => JSON.stringify(v).length;
const bytesOf = b => isStored(b) ? b.stored.size : b.source && typeof b.source.data === 'string' ? Math.floor(b.source.data.length * 0.75) : (b.text || '').length;
// What a block weighs in the request: a stored one what it will weigh with its bytes back, without fetching them.
const weigh = b => isStored(b) ? sizeOfStored(b) : sizeOf(b);
const mb = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;
const inner = t => String(t || '').replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>\s*$/, '');
const fileText = (name, note, text) => `<file name="${name}" note="${note}">\n${text}\n</file>`;
// The start and the end of a text, as much as keep characters, with a line in between that says what was left out.
function cut(text, keep, rest) {
  if (text.length <= keep) return text;
  const head = Math.floor(keep * 0.6), tail = Math.max(0, keep - head);
  return `${text.slice(0, head)}\n\n[… ${(text.length - keep).toLocaleString('en')} characters left out here: the message was too large to send whole. ${rest}]\n\n${tail ? text.slice(-tail) : ''}`;
}
const join = names => names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');

// sendChat: { messages } as it would be sent. computer: the model can run commands on the computer, where the attached
// files are. masked: the privacy mask is on (a picture or a PDF that was not read as text does not go to the computer).
// Gives { chat, size, note, said }: the messages to send, the size of their JSON, what was changed, in words ('' when it
// fitted as it was), and the same by kind for mergeSaid. signal stops the fetch of a file kept on the Sleutel server.
export async function fitRequest(sendChat, { limit = FIT.limit, computer = false, masked = false, signal } = {}) {
  const msgs = sendChat.messages.map(m => Array.isArray(m.content) ? { ...m, content: m.content.slice() } : m);
  let size = sizeOf(msgs);
  msgs.forEach(m => m.role === 'user' && Array.isArray(m.content) && m.content.forEach(b => { if (isStored(b)) size += weigh(b) - sizeOf(b); }));
  if (size <= limit) return { chat: sendChat, size, note: '', said: null };
  const last = msgs.map(m => m.role).lastIndexOf('user'), items = [];
  msgs.forEach((m, mi) => m.role === 'user' && Array.isArray(m.content) && m.content.forEach((b, bi) => {
    if (b && b.fileName && !b.web) items.push({ mi, bi, b, size: weigh(b), old: mi !== last });
  }));
  // What came with earlier messages first, then what comes with this one; the largest first.
  items.sort((x, y) => (y.old - x.old) || (y.size - x.size));
  const said = { old: [], text: [], computer: [], part: [], out: [] }, at = it => ({ name: it.b.fileName, at: `${it.mi}:${it.bi}` });
  const put = (it, block) => { msgs[it.mi].content[it.bi] = block; size += sizeOf(block) - it.size; it.size = sizeOf(block); };
  for (const it of items) {
    if (size <= limit) break;
    // A file of this message kept on the server is fetched: its text may be what still goes.
    if (isStored(it.b) && !it.old) { put(it, it.b = (masked && heldBlock(it.b)) || await fetchedFor(it.b, signal)); if (size <= limit) continue; }
    // Only a file of an earlier message is still a reference here: it is not fetched, and the text of a PDF of it is the
    // one this page read before, if any.
    const b = it.b, name = b.fileName, stored = isStored(b), pdf = (stored ? b.stored.kind : b.type) === 'document';
    let text = !stored && b.type === 'text' ? inner(b.text) : '';
    if (pdf) { try { text = stored ? storedText(b) || '' : await pdfText(b); } catch { text = ''; } }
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
    put(it, { type: 'text', fileName: name, text: `[${b.type === 'image' ? 'The picture' : 'The file'} ${name} (${mb(bytesOf(b))}) is left out: the message was too large to send with it.${atComputer}]` });
    said.out.push(at(it));
  }
  return { chat: { ...sendChat, messages: msgs }, size, note: noteOf(said), said };
}

// What fitRequest changed, by kind ({ old, text, computer, part, out }: for each file its name and its place in the
// request), in the words of the step.
export function noteOf(said) {
  const n = k => (said && said[k]) || [], names = k => n(k).map(x => x.name), one = k => n(k).length === 1;
  return [n('old').length ? `${n('old').length} file${one('old') ? '' : 's'} of earlier messages left out` : '',
    n('text').length ? `${join(names('text'))} sent as the text read from ${one('text') ? 'it' : 'them'}` : '',
    n('computer').length ? `${join(names('computer'))} on the computer, with ${one('computer') ? 'its' : 'their'} start and end in the message` : '',
    n('part').length ? `${join(names('part'))} sent in part, ${one('part') ? 'its' : 'their'} start and end` : '',
    n('out').length ? `${join(names('out'))} left out` : ''].filter(Boolean).join(', ');
}
// A request made to fit more than once (again when the files kept on the Sleutel server are back, again on a 413) says
// each file once: what the passes changed, joined by the place of each file in the request.
export function mergeSaid(a, b) {
  const out = {};
  for (const k of ['old', 'text', 'computer', 'part', 'out']) {
    const seen = new Set();
    out[k] = [...((a && a[k]) || []), ...((b && b[k]) || [])].filter(x => !seen.has(x.at) && seen.add(x.at));
  }
  return out;
}
