// A file of chats, as Export writes it and Import reads it: what such a file may bring in, and what of a chat goes out
// in one. Only the rules are here: nothing in this module touches the page or what is stored, so ui/backup.js and a
// restore from a backup read a file the same way, and test/unit/chat-file.test.js checks it without a browser.

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v), isText = v => typeof v === 'string', isNum = v => Number.isFinite(v);

/* ---- what comes in ---- */
// The rest of the page reads a message as Sleutel writes one: its content a list of blocks, each an object with a type,
// the text of a text block a string. A file made by another tool, or changed by hand, can hold anything, and one message
// the page cannot read stops the search, the drawing of the chat and the start of the page. So a message comes in as
// Sleutel would have written it, or not at all.
const readable = b => isObj(b) && isText(b.type) && (b.type !== 'text' || isText(b.text));
// What a Python run leaves under its block (features/python.js): its output and error as text, its charts as PNG data
// (never an address, which the box would fetch), its files by name, and how a run that did not end by itself ended
// (end: Python could not be loaded, it was stopped, or it passed the time limit); whatever else a run holds comes from
// elsewhere.
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, BASE64 = /^[A-Za-z0-9+/]*={0,2}$/, ENDS = ['load', 'slow', 'stop', 'time'];
function readRun(r) {
  if (!isObj(r)) return null;
  const files = Array.isArray(r.files) ? r.files.filter(f => isObj(f) && isText(f.name) && f.name)
    .map(f => ({ name: f.name, ...(isNum(f.size) ? { size: f.size } : {}), ...(isText(f.b64) && BASE64.test(f.b64) ? { b64: f.b64 } : {}) })) : [];
  return { out: isText(r.out) ? r.out : '', err: isText(r.err) ? r.err : '', imgs: Array.isArray(r.imgs) ? r.imgs.filter(s => isText(s) && PNG.test(s)) : [], files,
    ...(isNum(r.ms) ? { ms: r.ms } : {}), ...(isNum(r.at) ? { at: r.at } : {}), ...(r.slim === true ? { slim: true } : {}), ...(ENDS.includes(r.end) ? { end: r.end } : {}) };
}
// A message as it may come in, or null; left counts each message left out. Text in place of the list of blocks becomes
// one text block. A reply still being written when the file was made comes in as written so far. The versions of a
// message (chat/versions.js) are each a list of messages read the same way; a version that holds none goes, and vi has
// to name one of them, else the message comes in as it is shown, without its other versions. The thread draws the
// reasoning of a reply as text and its steps, sources, answers of other models and files of a computer as lists of
// objects (ui/steps.js, ui/message-parts.js, features/compare.js, sandbox/tool.js): one of another shape lost the reply
// those and its buttons, as it could then be shown only as raw text, so each stays only in that shape. A reply the
// person edited says when (edited, a time: chat/versions.js editedReply); any other value of it goes. Every other field
// stays.
function readMessage(m, left) {
  if (!isObj(m) || (m.role !== 'user' && m.role !== 'assistant')) { left.messages++; return null; }
  const content = isText(m.content) ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content.filter(readable) : [];
  if (!content.length) { left.messages++; return null; }
  const { pending: _pending, versions, vi, runs, reasoning, steps, sources, compare, sandboxFiles, edited, ...rest } = m, out = { ...rest, content };
  if (isText(reasoning)) out.reasoning = reasoning;
  if (isNum(edited)) out.edited = edited;
  for (const [k, list] of Object.entries({ steps, sources, compare, sandboxFiles })) if (Array.isArray(list)) out[k] = list.filter(isObj);
  if (isObj(runs)) {
    const kept = Object.entries(runs).map(([k, r]) => [k, readRun(r)]).filter(([, r]) => r);
    if (kept.length) out.runs = Object.fromEntries(kept);         // fromEntries: a key such as __proto__ stays a key
  }
  if (Array.isArray(versions) && Number.isInteger(vi) && vi >= 0 && vi < versions.length) {
    const tails = []; let shown = -1;
    versions.forEach((tail, k) => {
      const t = Array.isArray(tail) ? tail.map(x => readMessage(x, left)).filter(Boolean) : [];
      if (!t.length) return;
      if (k === vi) shown = tails.length;
      tails.push(t);
    });
    if (shown > -1) { out.versions = tails; out.vi = shown; }
  }
  return out;
}
// A canvas as features/canvas.js reads one: its versions a list of texts, of which vi is the one shown (when it names
// none, the newest), and a title. A canvas with no text in it is left out.
function readCanvas(cv) {
  if (!isObj(cv) || !Array.isArray(cv.versions)) return null;
  const versions = cv.versions.filter(v => isObj(v) && isText(v.text));
  if (!versions.length) return null;
  const at = Number.isInteger(cv.vi) ? versions.indexOf(cv.versions[cv.vi]) : -1;
  return { ...cv, title: isText(cv.title) ? cv.title : 'Untitled', versions, vi: at > -1 ? at : versions.length - 1 };
}
// A work plan as features/plan.js reads one: its steps a list of objects.
const readPlan = p => isObj(p) && Array.isArray(p.steps) ? { ...p, steps: p.steps.filter(isObj) } : null;
// The chats and projects of a file (the parsed JSON, or its text) that are new here: { chats, projects, skipped }, or
// null when it holds no list of chats. haveId(id) says whether a chat with that id is here already. A chat needs an id
// (a string) that is not here and not earlier in the file, and a list of messages of which at least one can be read; it
// gets a title and a time when it has none. What the list of chats and the opening of a chat read of it comes in as
// they read it, as one of another shape stopped the start of the page on every device of the account (the list draws
// and sorts the labels of every chat), or the opening of the chat: labels as names, a canvas and a work plan with their
// lists (readCanvas, readPlan), else without them. It comes in as an ordinary chat: one marked private is never kept
// (core/local.js) and would be gone once left, and _slim marks a chat that this browser had to shorten, which is never
// synced. Every other field of it stays as it is: those of several computers (computers, envId) as well. skipped
// counts the chats and messages that are left out because they could not be read:
// not those of a chat that is here already, nor a chat that had no messages to begin with. A project needs an id and a
// name; whether one is here already is for the caller.
export function readChatsFile(json, haveId = () => false) {
  let j = json;
  if (isText(j)) { try { j = JSON.parse(j); } catch { return null; } }
  const list = Array.isArray(j) ? j : isObj(j) ? j.chats : null;
  if (!Array.isArray(list)) return null;
  const left = { chats: 0, messages: 0 }, taken = new Set(), chats = [], now = Date.now();
  for (const c of list) {
    if (!isObj(c) || !isText(c.id) || !c.id || !Array.isArray(c.messages)) { left.chats++; continue; }
    if (haveId(c.id) || taken.has(c.id)) continue;
    const had = left.messages;
    let messages;
    // A file made by hand can nest versions deeper than the reading can follow: such a chat is one that cannot be read.
    try { messages = c.messages.map(m => readMessage(m, left)).filter(Boolean); } catch { messages = null; }
    if (!messages || !messages.length) { left.messages = had; if (!messages || c.messages.length) left.chats++; continue; }
    taken.add(c.id);
    const { private: _private, _slim, labels, canvas, plan, ...rest } = c, cv = readCanvas(canvas), pl = readPlan(plan);
    chats.push({ ...rest, ...(Array.isArray(labels) ? { labels: labels.filter(l => isText(l) && l) } : {}), ...(cv ? { canvas: cv } : {}), ...(pl ? { plan: pl } : {}),
      title: isText(c.title) ? c.title : 'Imported chat', updatedAt: isNum(c.updatedAt) ? c.updatedAt : now, messages });
  }
  const projects = [], pids = new Set();
  for (const p of isObj(j) && Array.isArray(j.projects) ? j.projects : []) {
    if (!isObj(p) || !isText(p.id) || !p.id || !isText(p.name) || !p.name || pids.has(p.id)) continue;
    pids.add(p.id); projects.push({ ...p });
  }
  return { chats, projects, skipped: left };
}

/* ---- what goes out ---- */
// The hidden names of the privacy mask (features/mask.js) in a chat: maskWords, the names it hides, and maskMap, each
// placeholder with the value it stands for, and maskKeep, the values it sends as they are. A name found in your own texts (what is remembered, your instructions)
// goes into those of every chat they are sent with, also of a chat that never names it, and an export is a plain file.
// So an export keeps of them what occurs in the chat itself. Both fields stay: a reply that came back under the mask
// (masked) holds its names put back and is not read for names again, after an import too.
//
// What occurs in a chat is looked for in all of its text, whatever space stands in a name (the mask finds 'Els
// Peeters' across a line break too), but not in the bytes of a file or a chart: in a picture of a megabyte of base64
// almost any short name occurs by chance.
const isBytes = s => s.length >= 100 && (/^data:[^,]*;base64,/.test(s) || /^[A-Za-z0-9+/=_-]+$/.test(s));
const OWN = new Set(['maskWords', 'maskMap', 'maskKeep', 'namesSeen', '_slim']);
const textOf = (v, out) => {
  if (isText(v)) { if (!isBytes(v)) out.push(v); }
  else if (Array.isArray(v)) v.forEach(x => textOf(x, out));
  else if (isObj(v)) Object.values(v).forEach(x => textOf(x, out));
  return out;
};
const flat = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
// Every block of a chat: of its messages and of the versions of its answers.
function* blocksOf(c) {
  const of = m => isObj(m) && Array.isArray(m.content) ? m.content.filter(isObj) : [];
  for (const m of Array.isArray(c.messages) ? c.messages : []) {
    yield* of(m);
    if (isObj(m) && Array.isArray(m.versions)) for (const tail of m.versions) if (Array.isArray(tail)) for (const v of tail) yield* of(v);
  }
}
// Whether the text the mask read of a file is in the chat: that of a text file is its block, that of a PDF its localText;
// of a picture or a file no service reads only the name is read, which stands in the block. A file still kept on the
// Sleutel server (one the export could not fetch) has its text there.
const textHere = b => isObj(b.stored) ? b.stored.kind === 'image' || b.stored.kind === 'binary' || (b.stored.kind === 'document' && isText(b.localText))
  : b.type !== 'document' || isText(b.localText);
// The chat as it goes into a file of chats: without _slim (a mark of this browser's storage), and with the hidden names
// that occur in it. Only when all the mask read for the chat is in it: the marks in namesSeen stand for texts that went
// along with it (passages of project files, the description of a computer, the canvas, the work plan), and a mark says
// that its names are known; such a text, and a PDF or a file whose text is not in the chat, is not read again after an
// import, so its names stay as they are. A placeholder whose value goes keeps its place, standing for itself: the next
// name masked after an import gets the next number (maskText counts them), so no number stands for two names.
export function chatForFile(chat) {
  const { _slim, ...c } = chat;
  const words = Array.isArray(c.maskWords), map = isObj(c.maskMap), keep = Array.isArray(c.maskKeep);
  if (!words && !map && !keep) return c;
  const seen = c.namesSeen != null && !(Array.isArray(c.namesSeen) && !c.namesSeen.length);
  if (seen || ![...blocksOf(c)].every(textHere)) return c;
  const t = flat(textOf(Object.entries(c).filter(([k]) => !OWN.has(k)).map(([, v]) => v), []).join('\n'));
  const occurs = s => isText(s) && !!flat(s) && t.includes(flat(s));
  if (words) c.maskWords = c.maskWords.filter(occurs);
  if (keep) c.maskKeep = c.maskKeep.filter(occurs);
  if (map) c.maskMap = Object.fromEntries(Object.entries(c.maskMap).map(([ph, v]) => [ph, occurs(v) || occurs(ph) ? v : ph]));
  return c;
}
