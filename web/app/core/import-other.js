// The export of ChatGPT or Claude.ai (their conversations.json, taken out of the zip by ui/backup.js) as chats of
// Sleutel. Only the rules are here: nothing in this module touches the page, what is stored or the network, so
// test/unit/import-other.test.js checks it without a browser. What comes in is the text of the conversation as it was
// shown: the questions and answers of the branch that was open, without what the service kept for itself (its system
// messages, hidden messages, calls to its tools, the model's reasoning). Pictures and the contents of attached files
// stay out; the names of attached files stand as the last line of their message.
import { isChatId } from './stored-rules.js';

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v), isText = v => typeof v === 'string';
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// The id of an imported chat: the service's own id after its name, so that the same file imported again adds nothing
// twice. An id the sync would refuse (other characters, too long, none at all) becomes a hash of it, the same every
// time (two FNV-1a sums of 32 bits: 16 hex digits).
function hashOf(s) {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519) ^ (b >>> 15); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
const idOf = (kind, raw) => isChatId(kind + '-' + raw) ? kind + '-' + raw : kind + '-' + hashOf(raw);
const titleOf = t => isText(t) && t.trim() ? t.trim() : 'Imported chat';
// A time of the file in milliseconds, or null: ChatGPT counts seconds, Claude.ai writes ISO dates.
const fromSeconds = s => Number.isFinite(s) && s > 0 ? Math.round(s * 1000) : null;
const fromIso = s => { const t = isText(s) ? Date.parse(s) : NaN; return Number.isFinite(t) && t > 0 ? t : null; };
const message = (role, text) => ({ role, content: [{ type: 'text', text }] });

/* ---- ChatGPT ---- */
// The kinds of content that are no part of the conversation as it was shown: the model's reasoning and the texts
// ChatGPT keeps about the person and itself. A message of another kind it shows (code, a quote of a page) cannot be read
// here and is counted as left out.
const QUIET = new Set(['thoughts', 'reasoning_recap', 'user_editable_context', 'model_editable_context']);
// The text of a message of the branch: '' when it is none of the conversation (the service's own, hidden, or a call to
// a tool), null when it is one that cannot be read. The parts of a text are joined with a line break; a picture among
// them is counted in pictures (seen) and left out, a spoken question keeps what was transcribed of it.
function gptText(m, seen) {
  if (!isObj(m) || !isObj(m.author)) return '';
  const role = m.author.role;
  if (role !== 'user' && role !== 'assistant') return '';
  if (isObj(m.metadata) && m.metadata.is_visually_hidden_from_conversation) return '';
  if (m.recipient !== undefined && m.recipient !== null && m.recipient !== 'all') return '';
  const c = m.content;
  if (!isObj(c)) return null;
  if (QUIET.has(c.content_type)) return '';
  if (c.content_type !== 'text' && c.content_type !== 'multimodal_text') return null;
  if (!Array.isArray(c.parts)) return null;
  const out = [];
  for (const p of c.parts) {
    if (isText(p)) out.push(p);
    else if (isObj(p) && p.content_type === 'audio_transcription' && isText(p.text)) out.push(p.text);
    else if (isObj(p) && /^image/.test(String(p.content_type || ''))) seen.pictures++;
  }
  return out.join('\n');
}
// The nodes of the branch that was open, first to last: from current_node up by parent, turned around. Without a
// current node that is there, from the last node that has no children. Each node once, however the parents point.
function branchOf(mapping, current) {
  let at = isText(current) && own(mapping, current) ? current : null;
  if (at === null) for (const [k, n] of Object.entries(mapping)) if (isObj(n) && !(Array.isArray(n.children) && n.children.length)) at = k;
  const path = [], was = new Set();
  while (at !== null && own(mapping, at) && !was.has(at)) {
    was.add(at);
    const n = mapping[at];
    if (!isObj(n)) break;
    path.push(n);
    at = isText(n.parent) ? n.parent : null;
  }
  return path.reverse();
}
function fromChatGPT(conv, seen) {
  if (!isObj(conv) || !isObj(conv.mapping)) return null;
  const messages = [];
  let unread = 0;
  for (const n of branchOf(conv.mapping, conv.current_node)) {
    const role = isObj(n.message) && isObj(n.message.author) ? n.message.author.role : '', t = gptText(n.message, seen);
    if (t === null) unread++;
    else if (t.trim()) messages.push(message(role, t));
  }
  const raw = isText(conv.id) && conv.id ? conv.id : isText(conv.conversation_id) && conv.conversation_id ? conv.conversation_id
    : JSON.stringify([conv.title ?? null, conv.create_time ?? null, conv.update_time ?? null]);
  const created = fromSeconds(conv.create_time), updated = fromSeconds(conv.update_time);
  return { raw, title: conv.title, created, updated, messages, unread };
}

/* ---- Claude.ai ---- */
// A message of the conversation: its text blocks joined with an empty line (the message's text when it has none), and
// the names of the files attached to it as its last line. null when it cannot be read.
function claudeMessage(m, seen) {
  if (!isObj(m) || (m.sender !== 'human' && m.sender !== 'assistant')) return null;
  const blocks = Array.isArray(m.content) ? m.content.filter(b => isObj(b) && b.type === 'text' && isText(b.text) && b.text.trim()).map(b => b.text) : [];
  const text = blocks.length ? blocks.join('\n\n') : isText(m.text) ? m.text : '';
  const files = [...(Array.isArray(m.attachments) ? m.attachments : []), ...(Array.isArray(m.files) ? m.files : [])].filter(f => isObj(f) && isText(f.file_name) && f.file_name.trim());
  seen.pictures += files.filter(f => f.file_kind === 'image').length;
  const names = [...new Set(files.map(f => f.file_name.trim()))];
  const all = [text.trim() ? text : '', names.length ? 'Attached: ' + names.join(', ') : ''].filter(Boolean).join('\n\n');
  return all ? message(m.sender === 'human' ? 'user' : 'assistant', all) : '';
}
function fromClaude(conv, seen) {
  if (!isObj(conv) || !Array.isArray(conv.chat_messages)) return null;
  const messages = [];
  let unread = 0;
  for (const m of conv.chat_messages) { const got = claudeMessage(m, seen); if (got === null) unread++; else if (got) messages.push(got); }
  const raw = isText(conv.uuid) && conv.uuid ? conv.uuid : JSON.stringify([conv.name ?? null, conv.created_at ?? null, conv.updated_at ?? null]);
  return { raw, title: conv.name, created: fromIso(conv.created_at), updated: fromIso(conv.updated_at), messages, unread };
}

const KINDS = {
  chatgpt: { is: c => isObj(c) && isObj(c.mapping), read: fromChatGPT, label: 'chatgpt' },
  claude: { is: c => isObj(c) && Array.isArray(c.chat_messages), read: fromClaude, label: 'claude-ai' },
};
// The conversations of an export of ChatGPT or Claude.ai (the parsed conversations.json, or its text) as chats:
// { from: 'chatgpt' | 'claude', chats, skipped: { chats, messages }, pictures }, or null when the file is neither (a list
// in which no conversation has the shape of one of them). Each chat comes in as an ordinary chat of Sleutel: its id
// from the service's (idOf), its title, a label for where it came from, the times of the file (now when it has none)
// and its messages as text blocks, without a model, a time or a cost. skipped counts what could not be read, as
// core/chat-file.js readChatsFile counts it: a conversation with messages of which none could be read is a chat left
// out (not one that had none to begin with), else each message that could not be read; a conversation that appears
// twice in the file comes in once. pictures counts the pictures left out.
export function readOtherExport(json) {
  let j = json;
  if (isText(j)) { try { j = JSON.parse(j); } catch { return null; } }
  if (!Array.isArray(j)) return null;
  const counts = Object.fromEntries(Object.keys(KINDS).map(k => [k, j.filter(KINDS[k].is).length]));
  const from = counts.chatgpt >= counts.claude ? 'chatgpt' : 'claude';
  if (!counts[from]) return null;
  const kind = KINDS[from], seen = { pictures: 0 }, skipped = { chats: 0, messages: 0 }, chats = [], taken = new Set(), now = Date.now();
  for (const conv of j) {
    const got = kind.is(conv) ? kind.read(conv, seen) : null;
    if (!got) { skipped.chats++; continue; }
    if (!got.messages.length) { if (got.unread) skipped.chats++; continue; }
    const id = idOf(from, got.raw);
    if (taken.has(id)) continue;
    taken.add(id); skipped.messages += got.unread;
    const updatedAt = got.updated ?? got.created ?? now;
    chats.push({ id, title: titleOf(got.title), pinned: false, createdAt: got.created ?? updatedAt, updatedAt, labels: [kind.label], messages: got.messages });
  }
  return { from, chats, skipped, pictures: seen.pictures };
}
