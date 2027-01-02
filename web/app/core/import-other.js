// The export of ChatGPT or Claude.ai (their conversations.json, taken out of the zip by ui/backup.js) as chats of
// Sleutel. Only the rules are here: nothing in this module touches the page, what is stored or the network, so
// test/unit/import-other.test.js checks it without a browser. What comes in is the text of the conversation as it was
// shown: the questions and answers of the branch that was open, with what the model wrote in an artifact of Claude.ai
// or a canvas of ChatGPT, without what the service kept for itself (its system messages, hidden messages, the work of
// its other tools, the model's reasoning). Pictures and the contents of attached files stay out; the names of attached
// files stand as the last line of their message.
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
// What an import made of a message before artifacts and canvases came in, where that is not what it makes now: the text
// of an answer without its artifacts, or '' for a message it left out (a canvas, an answer that was an artifact alone).
// againstHere reads it, so that a chat imported then is still the same conversation: the same file again adds nothing,
// and a newer one adds what was said since. Kept beside the message, never in it (nothing of it is stored or sent).
const BEFORE = new WeakMap();
// What the import of IMPROVE4 made of an answer with an update or a rewrite of a Claude.ai artifact that named no title of
// its own: it called it Artifact, where it now takes the title of the artifact it changes (artifactOf). A chat imported
// then is still the same conversation (againstHere), as with BEFORE.
const UNTITLED = new WeakMap();
// The last line of a message with attached files: their names, else how many pictures it held (when it held nothing else).
const attached = (names, pictures) => names.length ? 'Attached: ' + names.join(', ') : pictures ? `Attached: ${pictures === 1 ? 'a picture' : pictures + ' pictures'}` : '';
// The line a conversation starts with when its first question could not be read (a kind of message that is not imported):
// a chat that starts with an answer could not be gone on with, as a service takes a conversation only from a question.
const NO_FIRST = '(The first question of this conversation could not be imported.)';
// What the model wrote in an artifact or a canvas, as a line with its name and a code block of its text: the fence longer
// than any run of backticks in the text, so that the block holds all of it. A name is one line; a language is one word.
const oneLine = t => (isText(t) ? t.replace(/\s+/g, ' ').trim() : '');
const langOf = t => (isText(t) && /^[\w+#.-]{1,30}$/.test(t.trim()) ? t.trim() : '');
function codeBlock(head, text, lang) {
  const fence = '`'.repeat((text.match(/`+/g) || []).reduce((n, r) => Math.max(n, r.length + 1), 3));
  return `${head}\n\n${fence}${lang}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/* ---- ChatGPT ---- */
// The kinds of content that are no part of the conversation as it was shown: the model's reasoning and the texts
// ChatGPT keeps about the person and itself. A message of another kind it shows (code, a quote of a page) cannot be read
// here and is counted as left out.
const QUIET = new Set(['thoughts', 'reasoning_recap', 'user_editable_context', 'model_editable_context']);
// A canvas (canmore): the model's message to canmore.create_textdoc holds the text it wrote there, and one to
// canmore.update_textdoc its changes, as JSON in the text of a code content or in the first text part. A canvas comes in
// as its name and a code block (type code/python in Python, 'document' as text); a change as the name of the last canvas
// of the conversation (doc.name) and the text put in, 'rewritten' when it took the whole text, else 'changed part'.
// null: JSON that cannot be read, which makes the message one that could not be read.
const CANVAS = new Set(['canmore.create_textdoc', 'canmore.update_textdoc']);
const WHOLE = /^(?:\(\?[a-z]+\))?(?:\.\*|\^\.\*\$)$|^\/(?:\.\*|\^\.\*\$)\/[a-z]*$/i;
function canvasText(m, doc) {
  const c = m.content, raw = !isObj(c) ? undefined : c.content_type === 'code' ? c.text : Array.isArray(c.parts) ? c.parts[0] : undefined;
  let j = null;
  try { j = isText(raw) ? JSON.parse(raw) : null; } catch { j = null; }
  if (!isObj(j)) return null;
  if (m.recipient === 'canmore.create_textdoc') {
    if (!isText(j.content)) return null;
    doc.name = oneLine(j.name) || 'Canvas';
    const type = isText(j.type) ? j.type : '';
    return codeBlock(`**${doc.name}**`, j.content, type.startsWith('code/') ? langOf(type.slice(5)) : '');
  }
  const ups = Array.isArray(j.updates) ? j.updates.filter(u => isObj(u) && isText(u.replacement)) : [];
  if (!ups.length) return null;
  const name = doc.name || 'Canvas';
  return ups.map(u => codeBlock(`**${name}** (${isText(u.pattern) && WHOLE.test(u.pattern.trim()) ? 'rewritten' : 'changed part'})`, u.replacement, '')).join('\n\n');
}
// The text of a message of the branch: '' when it is none of the conversation (the service's own, hidden, or a call to
// a tool), null when it is one that cannot be read. The parts of a text are joined with a line break; a picture among
// them is counted in pictures (seen) and left out, a spoken question keeps what was transcribed of it. The names of the
// files attached to it (metadata.attachments) stand as its last line, 'Attached: report.pdf', as they do for Claude.ai;
// a message of pictures alone that have no name is 'Attached: a picture'. So a question made of a file or a picture
// alone keeps its place in the chat, and the answer to it is not the first message. What the model wrote in a canvas is
// a message of its own (canvasText); doc holds the name of the last canvas of the conversation.
function gptText(m, seen, doc) {
  if (!isObj(m) || !isObj(m.author)) return '';
  const role = m.author.role;
  if (role !== 'user' && role !== 'assistant') return '';
  if (role === 'assistant' && CANVAS.has(m.recipient)) return canvasText(m, doc);
  if (isObj(m.metadata) && m.metadata.is_visually_hidden_from_conversation) return '';
  if (m.recipient !== undefined && m.recipient !== null && m.recipient !== 'all') return '';
  const c = m.content;
  if (!isObj(c)) return null;
  if (QUIET.has(c.content_type)) return '';
  if (c.content_type !== 'text' && c.content_type !== 'multimodal_text') return null;
  if (!Array.isArray(c.parts)) return null;
  const out = [];
  let pictures = 0;
  for (const p of c.parts) {
    if (isText(p)) out.push(p);
    else if (isObj(p) && p.content_type === 'audio_transcription' && isText(p.text)) out.push(p.text);
    else if (isObj(p) && /^image/.test(String(p.content_type || ''))) pictures++;
  }
  seen.pictures += pictures;
  const files = isObj(m.metadata) && Array.isArray(m.metadata.attachments) ? m.metadata.attachments : [];
  const names = [...new Set(files.filter(f => isObj(f) && isText(f.name) && f.name.trim()).map(f => f.name.trim()))];
  const text = out.join('\n');
  return [text.trim() ? text : '', attached(names, !text.trim() ? pictures : 0)].filter(Boolean).join('\n\n');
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
  const messages = [], doc = { name: '' };
  let unread = 0;
  for (const n of branchOf(conv.mapping, conv.current_node)) {
    const role = isObj(n.message) && isObj(n.message.author) ? n.message.author.role : '', t = gptText(n.message, seen, doc);
    if (t === null) unread++;
    else if (t.trim()) { const got = message(role, t); if (role === 'assistant' && CANVAS.has(n.message.recipient)) BEFORE.set(got, ''); messages.push(got); }
  }
  const raw = isText(conv.id) && conv.id ? conv.id : isText(conv.conversation_id) && conv.conversation_id ? conv.conversation_id
    : JSON.stringify([conv.title ?? null, conv.create_time ?? null, conv.update_time ?? null]);
  const created = fromSeconds(conv.create_time), updated = fromSeconds(conv.update_time);
  return { raw, title: conv.title, created, updated, messages, unread };
}

/* ---- Claude.ai ---- */
// An artifact: a call of the tool 'artifacts' whose input holds the text the model wrote (content, to create or rewrite
// it) or a part of it (new_str, to update it), as its title and a code block in the language it names, else the one of
// its type. '' for any other block: the calls of other tools (a search, the analysis tool) and their results.
const ARTIFACT_LANG = { 'text/html': 'html', 'image/svg+xml': 'svg', 'application/vnd.ant.react': 'jsx', 'application/vnd.ant.mermaid': 'mermaid', 'text/markdown': 'markdown', 'application/vnd.ant.code': '' };
// An artifact that names no title of its own (an update, as real exports send it, or a rewrite) takes the title of the
// last artifact of its id created or rewritten before it in the conversation (titles: id -> title, filled here as the
// conversation is read, in its order; one that named none leaves the title it had), else Artifact, so that one artifact
// keeps one name from its first version to its last. titles null: as the import of IMPROVE4 named it (Artifact), for
// UNTITLED.
function artifactOf(b, titles) {
  if (!isObj(b) || b.type !== 'tool_use' || b.name !== 'artifacts' || !isObj(b.input)) return '';
  const i = b.input, update = i.command === 'update', text = update ? i.new_str : i.content, id = isText(i.id) ? i.id : '';
  if (titles && !update && id && oneLine(i.title)) titles.set(id, oneLine(i.title));
  if (!isText(text) || !text.trim()) return '';
  const lang = langOf(i.language) || (isText(i.type) && own(ARTIFACT_LANG, i.type) ? ARTIFACT_LANG[i.type] : '');
  const title = oneLine(i.title) || (titles && id && titles.get(id)) || 'Artifact';
  return codeBlock(`**${title}**${update ? ' (changed part)' : ''}`, text, lang);
}
// A message of the conversation: its text blocks and artifacts in their order, joined with an empty line (the message's
// text when it has none), and the names of the files attached to it as its last line. null when it cannot be read.
function claudeMessage(m, seen, titles) {
  if (!isObj(m) || (m.sender !== 'human' && m.sender !== 'assistant')) return null;
  const files = [...(Array.isArray(m.attachments) ? m.attachments : []), ...(Array.isArray(m.files) ? m.files : [])].filter(f => isObj(f) && isText(f.file_name) && f.file_name.trim());
  seen.pictures += files.filter(f => f.file_kind === 'image').length;
  const names = [...new Set(files.map(f => f.file_name.trim()))];
  const textWith = named => {
    const blocks = Array.isArray(m.content) ? m.content.map(b => (isObj(b) && b.type === 'text' && isText(b.text) && b.text.trim() ? b.text : artifactOf(b, named))).filter(Boolean) : [];
    const text = blocks.length ? blocks.join('\n\n') : isText(m.text) ? m.text : '';
    return [text.trim() ? text : '', attached(names, 0)].filter(Boolean).join('\n\n');
  };
  const all = textWith(titles), untitled = textWith(null);
  if (!all) return '';
  const got = message(m.sender === 'human' ? 'user' : 'assistant', all);
  if (untitled !== all) UNTITLED.set(got, untitled);
  // As an import made it before artifacts came in: of the text blocks alone (BEFORE).
  const plain = Array.isArray(m.content) ? m.content.filter(b => isObj(b) && b.type === 'text' && isText(b.text) && b.text.trim()).map(b => b.text) : [];
  const was0 = plain.length ? plain.join('\n\n') : isText(m.text) ? m.text : '';
  const was = [was0.trim() ? was0 : '', attached(names, 0)].filter(Boolean).join('\n\n');
  if (was !== all) BEFORE.set(got, was);
  return got;
}
function fromClaude(conv, seen) {
  if (!isObj(conv) || !Array.isArray(conv.chat_messages)) return null;
  const messages = [];
  let unread = 0;
  const titles = new Map();           // the titles of the artifacts of this conversation, by their id (artifactOf)
  for (const m of conv.chat_messages) { const got = claudeMessage(m, seen, titles); if (got === null) unread++; else if (got) messages.push(got); }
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
// and its messages as text blocks, without a model, a time or a cost, starting with a question (NO_FIRST stands for one
// that could not be read). A conversation with a name of its own keeps it (titled: the page does not name it anew after
// its first reply here, which would send the imported question to a model for it). skipped counts what could not be read, as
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
    if (got.messages[0].role !== 'user') got.messages.unshift(message('user', NO_FIRST));
    const updatedAt = got.updated ?? got.created ?? now, named = isText(got.title) && !!got.title.trim();
    chats.push({ id, title: titleOf(got.title), ...(named ? { titled: true } : {}), pinned: false, createdAt: got.created ?? updatedAt, updatedAt,
      labels: [kind.label], messages: got.messages });
  }
  return { from, chats, skipped, pictures: seen.pictures };
}

// How a chat here stands to the same conversation in a newer file (the chat of an import before, on the same id):
// { kind: 'more', more } when the chat is as it was imported and the file goes on after it (more: the messages that came
// after, to add), { kind: 'same', more: [] } when the file holds nothing that is not here (the same file again, an older
// one, or a chat gone on here after all the file has), and { kind: 'changed', more: [] } when both hold messages the
// other lacks: changed here since its import (an edit, a question of its own), so it is left as it is. Messages are
// compared by their role and the text of their text blocks. A chat imported before artifacts and canvases came in is
// compared as that import made it (BEFORE), and one imported while an update of an artifact was called Artifact as that
// import made it (UNTITLED): a message of the file is the same as one here when it is what that import made of it, and
// one it left out is passed over where the chat here goes on without it. One it left out at the end
// of the file comes in with what follows it, as it cannot be told from one said since.
const textOf = m => !isObj(m) ? '' : isText(m.content) ? m.content
  : Array.isArray(m.content) ? m.content.filter(b => isObj(b) && b.type === 'text' && isText(b.text)).map(b => b.text).join('\n') : '';
const sameMessage = (a, b) => isObj(a) && isObj(b) && a.role === b.role && textOf(a) === textOf(b);
export function againstHere(here, there) {
  const mine = isObj(here) && Array.isArray(here.messages) ? here.messages : null, theirs = isObj(there) && Array.isArray(there.messages) ? there.messages : [];
  if (!mine) return { kind: 'changed', more: [] };
  const asBefore = (a, b) => isObj(a) && a.role === b.role && ((BEFORE.has(b) && textOf(a) === BEFORE.get(b)) || (UNTITLED.has(b) && textOf(a) === UNTITLED.get(b)));
  let j = 0;
  for (const m of mine) {
    while (j < theirs.length && BEFORE.get(theirs[j]) === '' && !sameMessage(m, theirs[j])) j++;
    if (j >= theirs.length) return { kind: 'same', more: [] };
    if (!sameMessage(m, theirs[j]) && !asBefore(m, theirs[j])) return { kind: 'changed', more: [] };
    j++;
  }
  return j < theirs.length ? { kind: 'more', more: theirs.slice(j) } : { kind: 'same', more: [] };
}
