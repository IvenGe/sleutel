// The privacy mask: private values are replaced before a message leaves this device, and put back in the reply.
import { I } from '../core/icons.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { $, el } from '../core/dom.js';
import { PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { unb64 } from '../core/vault.js';
import { saveChats, saveSettings } from '../core/save.js';
import { on } from '../core/events.js';
import { blockKind, INLINE_MAX, isStored, keyOf } from '../core/stored-rules.js';
import { cannotSend, materialize } from '../core/stored.js';
import { ask } from '../chat/api.js';
import { routerModel } from '../chat/router.js';
import { checkedText, loadScript } from '../files/libs.js';
import { afterArticle, alsoSurnames, asName, hiddenRows, isFiller, isKind, listIn, lowNear, masker, maskWith, nameIn, NAMES_AGAIN, NAMES_PROMPT, saysNone, sentView, writtenAs } from './mask-rules.js';
import { openEditor } from '../ui/editor.js';
import { openPanel, pbtn } from '../ui/panel.js';
import { toast } from '../ui/toast.js';
import { openKeyFor } from '../ui/settings.js';
import { selectEl, settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { chatHasDevice } from '../paired/registry.js';
import { MASK_DEVICE_NOTE } from '../paired/words.js';

if (!S.mask || typeof S.mask !== 'object') S.mask = { on: false, words: [], detect: true };
export const MASK_HINT = 'Privacy: some values in this conversation are replaced by placeholders such as ⟦NAME-1⟧ or ⟦EMAIL-2⟧. Each placeholder stands for one consistent real value (a name, e-mail address, phone number, IP address, account number or other private term). Reason about them as if they were the real values and copy every placeholder into your answer exactly as written, character for character; never invent or alter one.';
const PH_RE = /⟦[A-Z]+-\d+⟧/g;
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdfWorker = null;
const withTimeout = (promise, ms, what) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(what + ' took too long')), ms))]);
const limitSignal = (signal, ms) => ms && AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : signal;
// How long the local model may take to look for names, in seconds (Settings › Modes › Privacy mask): once for the
// messages and texts, once for the files. 0: as long as it takes; Stop still ends it.
export const WAITS = [[60, '1 minute'], [180, '3 minutes'], [600, '10 minutes'], [0, 'As long as it takes']];
const waitSecs = () => { const w = S.mask && S.mask.wait; return WAITS.some(([v]) => v === w) ? w : 180; };
// The text of the PDFs kept on the Sleutel server, read on this device: on the reference, as the block kept it inline
// (core/stored-rules.js referenceOf), so that it is not fetched and read again after a reload; one that is large itself
// only while the page is open, by its file (chat and fid), as a large file is not kept in the chat.
const STORED_TEXT = new Map();
export const storedText = b => typeof b.localText === 'string' ? b.localText : STORED_TEXT.get(keyOf(b.stored));
// The PDF reader (pdf.js) did not load: not reached, or refused because its file is not the one it was made for
// (files/libs.js HASHES). The error says so (pdfReader), so that what goes in the place of the PDF does not say that it
// has no text; its message stays 'load', as features/kb.js tells the person that the tool did not load by it.
const readerGone = () => Object.assign(new Error('load'), { pdfReader: true });
// A PDF's text, read on this device (cached on the block). One kept on the server is fetched first (signal stops that).
export async function pdfText(b, progress, signal) {
  if (isStored(b)) {
    const had = storedText(b); if (typeof had === 'string') return had;
    const t = await pdfText(await materialize(b, { signal }), progress);
    if (t.length <= INLINE_MAX) b.localText = t; else STORED_TEXT.set(keyOf(b.stored), t);
    return t;
  }
  if (typeof b.localText === 'string') return b.localText;
  await loadScript(PDFJS + 'pdf.min.js').catch(() => { throw readerGone(); });
  if (!pdfWorker) {                                                               // a worker from another site is blocked, so run it from a blob
    // only the file it was made for (files/libs.js checkedText): a changed or unreachable one is a reader that did not load
    const code = await checkedText(PDFJS + 'pdf.worker.min.js').catch(() => { throw readerGone(); });
    pdfWorker = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;
  }
  const read = async () => {
    const doc = await window.pdfjsLib.getDocument({ data: unb64(b.source.data), isEvalSupported: false }).promise, pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      progress && progress(`reading ${b.fileName || 'the PDF'} on your device, page ${i} of ${doc.numPages}`);
      const tc = await (await doc.getPage(i)).getTextContent();
      pages.push(`--- page ${i} ---\n` + tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').trim());
    }
    doc.destroy && doc.destroy();
    return pages.join('\n\n').trim();
  };
  b.localText = await withTimeout(read(), 120000, 'Reading the PDF');
  return b.localText;
}
// With the mask on, a chat is sent with its PDFs as (masked) text and without images. A file kept on the Sleutel server
// (core/stored.js) is read as it was attached: a PDF is fetched and read on this device, a text is fetched, a picture is
// not sent and not fetched, a file the services cannot read goes as its line. One of the newest message that cannot be
// fetched stops the reply (the error says why, with Retry); one of an earlier message stays a reference, which
// chat/send.js leaves out with a line that says so. signal stops the fetching.
const fetchFailed = e => !!e && typeof e.kind === 'string';
// Why a PDF went as a line instead of its text: the reader did not load, it could not read this file (an error, a file
// that is no PDF inside, or no end within its time), or it read no text (a scan).
const notRead = e => !e ? 'this PDF has no readable text (probably a scan)'
  : e.pdfReader ? 'the PDF reader could not be loaded, so its text could not be read on this device' : 'its text could not be read on this device';
// The text of each stored text file that maskFiles fetched to send and that was not read to the end for names yet, by
// its block: the local model reads that very text (fileText, which then lets it go), never a second fetch that may fail
// (Sleutel locked meanwhile, the connection gone) and so leave what goes out unread.
const SENT_TEXT = new WeakMap();
export async function maskFiles(chat, sendChat, progress, signal) {
  let changed = false;
  const newest = sendChat.messages.map(m => m.role).lastIndexOf('user');
  const messages = await Promise.all(sendChat.messages.map(async (m, mi) => {
    if (m.role !== 'user' || !(m.content || []).some(b => b.type === 'document' || b.type === 'image' || isStored(b))) return m;
    changed = true;
    const content = [];
    for (const b of m.content) {
      const kind = blockKind(b);
      if (kind === 'document') {
        let t = '', failed = null;
        try { t = await pdfText(b, progress, signal); }
        catch (e) {
          if (e.name === 'AbortError' || (signal && signal.aborted)) throw e;
          if (fetchFailed(e)) { if (mi === newest) throw cannotSend(b, e); content.push(b); continue; }
          console.warn('pdf text', e); failed = e;
        }
        const name = b.fileName || 'document.pdf';
        content.push({ type: 'text', fileName: b.fileName, text: t.replace(/--- page \d+ ---/g, '').trim()
          ? `<file name="${name}" note="PDF text read on the user's device; private values replaced">\n${t}\n</file>`
          : `[The PDF "${name}" was not sent: the privacy mask is on and ${notRead(failed)}.]` });
      } else if (kind === 'image') content.push({ type: 'text', fileName: b.fileName, text: `[The image "${b.fileName || 'image'}" was not sent: the privacy mask is on and images can't be masked.]` });
      else if (isStored(b)) {
        try { const got = await materialize(b, { signal }); if (b.stored.kind === 'text' && b.stored.namesRead !== true) SENT_TEXT.set(b, got.text); content.push(got); }
        catch (e) { if (e.name === 'AbortError' || (signal && signal.aborted)) throw e; if (mi === newest) throw cannotSend(b, e); content.push(b); }
      } else content.push(b);
    }
    return { ...m, content };
  }));
  return changed ? { ...sendChat, messages } : sendChat;
}
/* ---- names ---- */
// Under the mask the local model reads for names, before it leaves this computer, all that goes to a service and was
// not written there under the mask: every message of the user and every reply that did not come back under the mask
// (one written on this computer, one written while the mask was off or while the local model could not read all that
// went out), the files of the user, and what goes along with them (your own instructions, what is remembered, the
// agents, the canvas, the work plan, passages of project files, what a command printed). What was read keeps a mark, so
// that it is read again only when it changes, also after the page is loaded again: a message its namesRead (a short hash
// of its text), a file how far it was read (namesUpTo, namesRead), a text that goes along its mark in chat.namesSeen, and
// your own texts, which every chat sends, their mark with the names found in them in S.maskSeen, so that a new chat
// has those names without asking again. A chat masks the names of your own texts it sends without keeping them in its
// words (ownNames): they go when the text changes or goes, also from the chats that sent it. A text the local model did
// not read (no answer in time, an error, or twice no list of names) gets no mark: nothing goes out while it is unread
// (heldError), and it is asked about again on the next try, by the local model in use then, piece by piece, so that a
// better model or a server that works again reads it.
// Before, a text answered about twice with no list counted as read; such a mark, written then, cannot be told from one
// of a real read, and stays one.
const PART = 6000, OVERLAP = 100, SEEN = 400, MINE = 1000, WHOLE = 12000, ROOM = 3000, BATCH = 150;
// The names found in your own texts, by the mark of each text. They are a secret like the texts they were found in
// (core/secrets.js): with encryption on they go to the server sealed. They were kept in S.mask.seen before, which the
// server can read: what is there moves here.
const ownSeen = () => { if (S.mask.seen) { S.maskSeen = { ...S.mask.seen, ...(S.maskSeen || {}) }; delete S.mask.seen; } return S.maskSeen || {}; };
// The names of your own texts that each chat masks, by chat id: for each text it sends (by its mark), the names found
// in it. Kept only in this page, never in the chat: they were in chat.maskWords before, which went to the server and
// into exports with every chat, also where the name is never written, and stayed after the text was forgotten. A
// reading given your own texts (mine) sets them anew; maskText masks them as words. A chat saved before keeps the names
// its words already hold.
const ownNames = new Map();
// A chat that no reading given your own texts has set in this page (one whose agents are asked while the local model
// does not look for names, a reply written on this computer) masks the names of all your own texts read before, as
// the settings hold them (read only: moving them out of S.mask.seen is left to a reading, which saves the settings).
const ownWords = chat => { const m = chat && ownNames.get(chat.id); return m ? [...m.values()].flat() : [S.maskSeen, S.mask.seen].flatMap(o => Object.values(o || {})).filter(Array.isArray).flat(); };
// When each of your own texts was last forgotten (by a count of forgettings): a reading that was under way then does
// not write back what it found in that text, which forgetSeen has just taken out of the settings.
let forgets = 0; const forgotAt = new Map();
const textMark = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return t.length.toString(36) + '.' + (h >>> 0).toString(36); };
// A name as it stands in a text, whatever space is in it: a line break, a non-breaking space.
const flat = s => String(s).toLowerCase().replace(/\s+/g, ' ');
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// What is read of a message: its text, and the names of its pictures and PDFs, which go out with it under the mask
// ('[The image "…" was not sent …]', <file name="…">). A text file has its name in its own text; a page from the web
// is named by its address, which stands in the message itself.
// A picture or a PDF kept on the Sleutel server is named the same way: its reference is a text block, which names it.
const namesText = m => (m.content || []).map(b => ['image', 'document'].includes(blockKind(b)) ? (b.fileName && !b.web ? b.fileName : null)
  : b.type === 'text' ? (b.fileName ? null : b.text) : null).filter(x => x != null).join('\n');
// A reply that came back from a service under the mask holds the names the mask knew as placeholders, put back
// afterwards: it is not read (masked). One saved before replies were marked shows it in its step about the mask, as
// long as that step does not say that the local model left something unread. A reply written on this computer did not
// come from a service, also when a step about the mask stands above it (the discussion of the agents has one).
const MASK_STEP = /^(?:Masked \d+ private values?|Nothing private found to mask|Names not checked)$/;
export const cameMasked = m => !!m && m.role === 'assistant' && m.provider !== 'local' && (m.masked !== undefined ? !!m.masked
  : (m.steps || []).some(st => st.t === 'route' && MASK_STEP.test(st.label || '') && !/local model/.test(st.reason || '')));
const readable = m => !!m && !m.pending && (m.role === 'user' || (m.role === 'assistant' && !cameMasked(m)));
const unreadForNames = msgs => msgs.filter(m => readable(m) && namesText(m).trim() && m.namesRead !== textMark(namesText(m)));
// A text in pieces as long as the local model reads at once. They overlap a little: a name cut at the end of one
// piece is whole at the start of the next.
const pieces = t => { const out = []; for (let i = 0; ; i += PART - OVERLAP) { out.push(t.slice(i, i + PART)); if (i + PART >= t.length) return out; } };
// The parts the local model reads: what is short goes together, up to PART characters. A part holds bits, a piece of
// a thing each; a thing is read once all its pieces are (left counts them down).
function partsOf(things) {
  const parts = []; let part = null;
  for (const th of things) {
    const ps = pieces(th.text); th.left = ps.length;
    for (const p of ps) {
      if (!part || part.text.length + 2 + p.length > PART) parts.push(part = { text: '', bits: [] });
      part.text += (part.text ? '\n\n' : '') + p; part.bits.push({ th, text: p });
    }
  }
  return parts;
}
// A part the local server would not read, or answered about with no list of names, is read again bit by bit: a text
// it cannot read then does not keep the texts read together with it unread. Not when a bit read on its own in this
// reading failed the same way already: then the server or the model most likely fails on each bit as well, and asking
// them one by one would only make every reply wait longer, more so as the chat grows.
const apart = part => part.bits.map(b => ({ text: b.text, bits: [b] }));
// A list of marks kept to max: the oldest go first, but never one of what goes out now (now).
const trim = (list, max, now) => { const out = list.slice(); for (let i = 0; out.length > max && i < out.length;) { if (now.has(out[i])) i++; else out.splice(i, 1); } return out; };
// Why the local model did not read all it was given, as the step says it. After the first three nothing more is asked.
const WHY = { slow: 'was too slow', away: 'could not be reached', none: 'is not loaded', error: 'gave an error', useless: 'gave no usable answer' };
// The note when no local model looks for names at all: none is set up, or spotting names is switched off (Settings ›
// Modes › Privacy mask). It is not a key of WHY, as those finish 'your local model …'. The step about the mask says it
// once; a command's step leaves it out (sandbox/tool.js).
export const NO_NAMES = 'no local model looks for names, so only the built-in patterns and your own words were used';
const STOPS = new Set(['slow', 'away', 'none']);
const noteOf = (why, read) => why ? `your local model ${why}, so ${read ? 'the built-in patterns covered the rest' : 'only the built-in patterns were used'}` : '';
// Under the mask nothing goes to a service that the local model was to read and did not: the request is held, and the
// error says why (MaskHeld), with Retry. Only an answer in a few fixed shapes counts (features/mask-rules.js listIn,
// saysNone). The names it found before it stopped are kept, so that Retry does not ask for them again.
const HELD = { slow: () => { const s = waitSecs(); return `did not finish looking for names within ${(WAITS.find(([v]) => v === s) || [0, s + ' seconds'])[1]}`; },
  away: () => 'could not be reached to look for names', none: () => 'is not loaded, so it could not look for names',
  error: () => 'gave an error while it looked for names', useless: () => 'gave no usable answer when it looked for names' };
// The step of a reading that held what was to go out says so, and why.
export const heldStep = (st, e) => { if (st && e && e.name === 'MaskHeld') Object.assign(st, { label: 'Nothing was sent', reason: e.why, done: true }); };
function heldError(key) {
  const why = (HELD[key] || HELD.error)(), e = new Error(`Your local model ${why}, so nothing was sent: the privacy mask sends nothing your local model has not read. `
    + (key === 'slow' ? 'Choose Retry, or let it wait longer in Settings › Modes › Privacy mask.'
      // it runs, but its answer has none of the shapes that are read: another local model may give one
      : key === 'useless' ? 'Choose Retry, or choose another local model in Settings › Modes › Save tokens.' : 'Check that it runs, then choose Retry.'));
  e.name = 'MaskHeld'; e.why = 'your local model ' + why; return e;
}
// The replies (by their signal) on which the local model was too slow once: later readings for the same reply do not
// wait for it again. missed: those on which a reading left something unread, so that the reply may hold a name the
// mask does not know (readAll).
const tooSlow = new WeakSet(), missed = new WeakSet();
export const readAll = signal => !!signal && !missed.has(signal);
// Whether a list of names leaves out one that an earlier answer about the same text gave (namesFrom: sure, the names of
// its items that were read and the name parts of those that were not), or is empty where that answer had items.
const lacks = (got, first) => (first.said > 0 && !got.length) || first.some(n => !got.some(g => flat(g) === flat(n)));
const keepNames = (chat, found) => { if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])]; };
// The names of an answer about a part. Those that stand in your own texts in it go with each text (th.found, kept with
// it once it is read, and at once in the chat's ownNames); the others, also a name that stands in no bit as a whole,
// go into the chat's words. A name that stands in your own text and in a message as well is a word of the chat.
function foundIn(chat, part, got) {
  const has = (b, n) => flat(b.text).includes(flat(n)), mine = part.bits.filter(b => b.th.found), here = ownNames.get(chat.id);
  keepNames(chat, got.filter(n => !mine.some(b => has(b, n)) || part.bits.some(b => !b.th.found && has(b, n))));
  mine.forEach(b => { const n = got.filter(x => has(b, x)); if (!n.length) return; b.th.found.push(...n); if (here) here.set(b.th.mark, [...new Set(b.th.found)]); });
}
// The names the chat knows that a text read now writes in another form, which the local model did not list for it:
// the surname on its own of a name it found before (features/mask-rules.js alsoSurnames), or a name without the marks
// on its letters, with a dash or an underscore in it (writtenAs). Only in what is read, so that a word does not become
// hidden everywhere.
function carried(chat, text) {
  const found = [...(chat.maskWords || []), ...ownWords(chat)], all = [...(S.mask.words || []), ...found], have = new Set(all.map(flat));
  return [...new Set([...alsoSurnames(found, text), ...all.flatMap(w => writtenAs(text, w))])].filter(n => !have.has(flat(n)));
}
// What the step about the mask says first: how many values it masked, or, when it masked none, whether names were
// looked for at all. note: what the reading of the step gave (readForNames). When no name was looked for (NO_NAMES) or
// none of it could be read (noteOf with nothing read), 'Nothing private found' would say more than is known.
const unchecked = note => note === NO_NAMES || /, so only the built-in patterns were used$/.test(note || '');
export const maskLabel = (n, note = '') => n ? `Masked ${n} private value${n === 1 ? '' : 's'}` : unchecked(note) ? 'Names not checked' : 'Nothing private found to mask';
// Has the local model read what goes to a service and was not read yet. msgs: messages; the newest message of the user
// is read first and on its own, then your own texts, then the other texts, then the other messages, newest first.
// mine: your own texts (instructions, what is remembered, the project, skills, agents), the same in every chat; their
// names come back without asking when they were read before, also while the local model is off, and they are the names
// of your own texts the chat masks from then on (ownNames). Without mine (null: what a command printed, what an agent
// said) the chat keeps those it has. texts: what else goes along (keep: false for what goes out only once, so that its
// marks are not kept). files: also the files of the user in the chat. One time limit for the messages and texts, one
// for the files. say(what) tells what it is reading. Gives the note for the step: '' when all was read. When something
// was left unread it fails with MaskHeld, which says why, so that nothing goes out (hold: false gives that reason as
// the note instead). Stop (the signal) ends it at once.
// Nothing of one reading stays in this module but what holds for the whole reply (tooSlow, missed, by its signal) and
// the names of your own texts per chat (ownNames), which only a reading given mine replaces: readings one after the
// other for one chat, as each command of a reply has, give the same names and ask nothing twice.
export async function readForNames(chat, signal, { msgs = [], mine = null, texts = [], files = false, say = null, reading = 'your local model looks for names', keep = true, hold = true } = {}) {
  if (!chat) return '';
  const own = [...new Set((mine || []).filter(t => t && t.trim()).flatMap(pieces))], had = ownSeen(), since = forgets;
  if (mine) ownNames.set(chat.id, new Map(own.flatMap(p => { const n = had[textMark(p)]; return Array.isArray(n) && n.length ? [[textMark(p), n.slice()]] : []; })));
  // No local model reads: what comes back may hold a name the mask does not know, and is read once one does (readAll).
  // The step says that no names were looked for, so that 'Nothing private found' does not read as if they were.
  if (!S.mask.detect || !ready('local')) { if (signal) missed.add(signal); return NO_NAMES; }
  signal = signal || new AbortController().signal;
  // alone: how a text asked about on its own failed in this reading (apart)
  const tally = { read: 0, why: '', key: '', slow: false, gone: false, alone: new Set() };
  const unread = unreadForNames(msgs), newest = chat.messages.filter(m => m.role === 'user').pop();
  const message = m => { const text = namesText(m), mark = textMark(text); return { text, mark, done: () => { m.namesRead = mark; } }; };
  // your own texts: the names found in each are kept with its mark
  const ownNow = new Set(own.map(textMark)), ownRead = [];
  const ownThings = own.filter(p => !had[textMark(p)]).map(p => { const th = { text: p, mark: textMark(p), found: [], done: () => ownRead.push(th) }; return th; });
  // what else goes along: a mark in the chat, for as long as it goes out
  const other = [...new Set(texts.filter(t => t && t.trim()).flatMap(pieces))], known = new Set(chat.namesSeen || []), now = new Set(other.map(textMark)), fresh = [];
  const otherThings = other.filter(p => !known.has(textMark(p))).map(p => { const mark = textMark(p); return { text: p, mark, done: () => fresh.push(mark) }; });
  const groups = [unread.includes(newest) ? [message(newest)] : [], ownThings, otherThings, unread.filter(m => m !== newest).reverse().map(message)];
  const parts = groups.flatMap(partsOf), read = [];
  if (tooSlow.has(signal)) { if (!parts.length) return ''; missed.add(signal); if (hold) throw heldError('slow'); return noteOf(WHY.slow, 0); }
  if (parts.length) {
    if (say) say(reading);
    const limit = limitSignal(signal, waitSecs() * 1000);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]; let got = await attempt(part.text, limit, signal, undefined, part.again);
      // A list cut off at its end: the names it gives whole are kept, but the rest of the part is not read. It counts as
      // no usable answer, so that the part is asked about again and nothing goes out until it is read. A list the second
      // time that leaves out a name the first one gave says the opposite of it: no usable answer either.
      if (got.cut) { foundIn(chat, part, got); part.first = got.sure; got = 'useless'; }
      else if (part.again && part.first && Array.isArray(got) && lacks(got, part.first)) got = 'useless';
      if (typeof got === 'string') {
        if (part.bits.length > 1 && !STOPS.has(got) && !tally.alone.has(got)) { parts.splice(i + 1, 0, ...apart(part)); continue; }
        if (part.bits.length === 1) tally.alone.add(got);
        // An answer that is not a list of names is asked for once more at once, and more strictly (NAMES_AGAIN): a model
        // may do better the second time.
        if (got === 'useless' && !part.again) { part.again = true; i--; continue; }
        if (tells(tally, got)) break;
        continue;
      }
      tally.read++; foundIn(chat, part, got); read.push(part);
      part.bits.forEach(b => { if (--b.th.left === 0) b.th.done(); });
    }
    // once all is read, the names known by then in the other forms in which what was read writes them
    read.forEach(part => { const more = carried(chat, part.text); if (more.length) foundIn(chat, part, more); });
  }
  if (files && !tally.gone && !(hold && tally.slow)) await readFiles(chat, signal, tally, say);
  if (tally.slow) tooSlow.add(signal);
  if (tally.why) missed.add(signal);
  if (keep) {
    if (other.length) chat.namesSeen = trim([...(chat.namesSeen || []).filter(x => !now.has(x)), ...[...now].filter(x => known.has(x) || fresh.includes(x))], SEEN, now);
    // a text of your own forgotten while it was read keeps no names in the settings; this chat masks them for this reply
    const kept = ownRead.filter(th => !((forgotAt.get(th.mark) || 0) > since));
    if (kept.length) {
      const all = { ...ownSeen() }; kept.forEach(th => { delete all[th.mark]; all[th.mark] = [...new Set(th.found)]; });
      S.maskSeen = Object.fromEntries(trim(Object.keys(all), MINE, ownNow).map(k => [k, all[k]])); saveSettings();
    }
  }
  if (hold && tally.why) throw heldError(tally.key);
  return noteOf(tally.why, tally.read);
}
// What came back from a service under the mask while all that went out was read (a canvas it changed, a work plan)
// holds no name the mask does not know: it is marked as read, so that it is not read again. markRead does that for a
// message.
export function markSeen(chat, texts) {
  const marks = [...new Set(texts.filter(t => t && t.trim()).flatMap(pieces).map(textMark))];
  if (marks.length) chat.namesSeen = trim([...(chat.namesSeen || []).filter(x => !marks.includes(x)), ...marks], SEEN, new Set(marks));
}
export const markRead = m => { m.namesRead = textMark(namesText(m)); return m; };
// Your own texts that are forgotten (a remembered fact deleted or changed, a project, a skill or an agent changed or
// gone, your instructions changed) take the names found in them along: here, from every chat that masks them, and,
// with the settings, on your other devices. Says whether the settings changed; the caller saves them. A name that
// stands in another of your own texts as well stays with that one.
export function forgetSeen(texts) {
  const had = ownSeen(), marks = new Set(texts.filter(t => t && String(t).trim()).flatMap(t => pieces(String(t))).map(textMark));
  marks.forEach(k => forgotAt.set(k, ++forgets));
  ownNames.forEach(m => marks.forEach(k => m.delete(k)));
  if (!Object.keys(had).some(k => marks.has(k))) return false;
  S.maskSeen = Object.fromEntries(Object.entries(had).filter(([k]) => !marks.has(k)));
  return true;
}
// A text of your own that changed or went, told where it was kept (ui/settings.js: your instructions): its names go,
// and the settings are saved with that.
on('own-text-gone', t => { if (forgetSeen([].concat(t))) saveSettings(); });
// Locked (ui/settings.js empties the key fields then): what is remembered and the names found in it are sealed and
// leave the settings (core/secrets.js), and the names of your own texts leave the chats here as well. The first
// reading after unlocking gives them back from the settings. What the chats last sent under the mask goes as well, and
// so does the panel of what a chat hides (openMaskPanel), which lists the chat's real values and what it last sent: the
// lock closes it, and nothing of it stays in the page while it is locked (ui/lock.js empties the other boxes).
on('keys-emptied', () => {
  ownNames.clear(); sentAs = new WeakMap(); sentBy.clear();
  if (document.getElementById('maskSent')) $('pnBody').textContent = '';
});
// Notes why a text was not read; true when nothing more should be asked. That reason is the one the step gives, as it
// stands for all that was left.
function tells(tally, why) {
  if (STOPS.has(why) || !tally.why) { tally.why = WHY[why]; tally.key = why; }
  if (why === 'slow') tally.slow = true; else if (STOPS.has(why)) tally.gone = true;
  return STOPS.has(why);
}
// One request to the local model: the names it found, or why it did not read the text (a key of WHY). again: it is
// asked once more, as its last answer could not be read.
async function attempt(text, limit, signal, allowed, again) {
  try { return await namesFrom(text, limit, allowed, again); }
  catch (e) { if (signal.aborted) throw e; return limit.aborted || e.name === 'TimeoutError' ? 'slow' : e.name === 'TypeError' ? 'away' : 'error'; }
}
// Finding names in a file: a short one is read as it is, like a message. In a long one the capitalised words and
// phrases are collected on this device first, and the local model is asked which of them are names, in batches: that
// finds most names fast. Then it reads the whole file all the same, for a name written in small letters.
const CAND_RE = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&'.-]*(?:[ \t]+(?:(?:van|de|der|den|von|du|la|le|di|da|ten|ter|op)[ \t]+)*\p{Lu}[\p{L}\p{N}&'.-]*){0,3}/gu;
const candidatesIn = t => { const seen = new Set(); for (const m of t.matchAll(CAND_RE)) { const w = m[0].replace(/[.'-]+$/, ''); if (w.length > 2 && w.length < 60) seen.add(w); } return [...seen]; };
const batchesOf = words => { const out = []; let cur = [], len = 0; for (const w of words) { if (cur.length && (cur.length >= BATCH || len + w.length + 1 > PART - 200)) { out.push(cur); cur = []; len = 0; } cur.push(w); len += w.length + 1; } if (cur.length) out.push(cur); return out; };
// What was read of a file is marked on its block; for a file kept on the Sleutel server in its reference (stored),
// whose text block is only the line that stands in for the file. The reference is one value: it is replaced, never
// changed in place.
const marksOf = b => isStored(b)
  ? { get: k => b.stored[k], set: (k, v) => { const s = { ...b.stored }; if (v === undefined) delete s[k]; else s[k] = v; b.stored = s; } }
  : { get: k => b[k], set: (k, v) => { if (v === undefined) delete b[k]; else b[k] = v; } };
// The text of a file the local model reads: a PDF's text read on this device, a text as it is. A file kept on the server
// as it was attached: a PDF by the text maskFiles read of it, a text as maskFiles sent it (else fetched), a file
// the services cannot read by its line. One that could not be fetched is not read; it is not sent either (maskFiles).
async function fileText(b, signal) {
  if (!isStored(b)) return b.type === 'document' ? b.localText : b.type === 'text' && b.fileName ? b.text : '';
  if (b.stored.kind === 'document') return storedText(b) || '';
  if (b.stored.kind === 'image') return '';
  if (SENT_TEXT.has(b)) { const t = SENT_TEXT.get(b); SENT_TEXT.delete(b); return t; }
  try { return (await materialize(b, { signal })).text || ''; } catch (e) { if (signal.aborted) throw e; return ''; }
}
// The files of the user in the chat that were not read to the end: those of the newest message first, then those of
// earlier ones, also of turns that stayed on this computer; when the local model was too slow already, only those of
// the newest message. One time limit for all of them. A file the local model did not get through is read on from there
// the next time (namesUpTo); one it would not read does not hold back the others.
async function readFiles(chat, signal, tally, say) {
  const users = chat.messages.filter(m => m.role === 'user').reverse();
  let limit = null;
  for (const msg of tally.slow ? users.slice(0, 1) : users) {
    for (const b of msg.content || []) {
      const mark = marksOf(b);
      if (mark.get('namesRead') === true) continue;
      const t = await fileText(b, signal);
      if (!t) continue;
      limit = limit || limitSignal(signal, waitSecs() * 1000);
      const cands = t.length > WHOLE ? candidatesIn(t) : [], todo = [...batchesOf(cands), ...pieces(t)], name = b.fileName || 'the file';
      for (let i = mark.get('namesUpTo') || 0, was = '', again = -1, first = null; i < todo.length; i++) {
        const batch = Array.isArray(todo[i]), now = batch ? `your local model checks ${cands.length} possible names in ${name}` : `your local model reads ${name} for names`;
        if (say && now !== was) say(was = now);
        // a name in the answer about a batch counts where it really occurs in the file
        if (again !== i) first = null;
        let got = await attempt(batch ? `Candidate words and phrases found in a document, one per line:\n${todo[i].join('\n')}` : todo[i], limit, signal, batch ? t : '', again === i);
        // A piece the local model gave no list of names for is asked for once more at once, and more strictly, as a message is
        // (readForNames). One it still could not read stays unread, to be read once it works again. A list cut off at its
        // end is no list of all the names, but those it gives whole are kept; one the second time that leaves out a name
        // the first one gave is no usable answer.
        if (got.cut) { keepNames(chat, got); first = got.sure; got = 'useless'; }
        else if (again === i && first && Array.isArray(got) && lacks(got, first)) got = 'useless';
        if (typeof got === 'string') {
          if (got === 'useless' && again !== i) { again = i; i--; continue; }
          if (tells(tally, got)) return;
          break;
        }
        keepNames(chat, got); if (!batch) keepNames(chat, carried(chat, todo[i])); tally.read++; mark.set('namesUpTo', i + 1);
      }
      if ((mark.get('namesUpTo') || 0) >= todo.length) { mark.set('namesRead', true); mark.set('namesUpTo', undefined); mark.set('namesTried', undefined); }
    }
  }
}
const maskMap = chat => (chat.maskMap = chat.maskMap || {});
// The words a chat hides as names, the longest first: yours, those the local model found in it, those of your own texts.
const hiddenWords = chat => [...new Set([...(S.mask.words || []), ...(chat.maskWords || []), ...ownWords(chat)].map(w => w.trim()).filter(w => w.length > 1))].sort((a, b) => b.length - a.length);
// What a chat sends as it is (chat.maskKeep, set in its panel, openMaskPanel): real values the mask leaves in its texts,
// found as a known value, by a pattern or as a word alike, compared in small letters. Their placeholders stay in the
// chat's map, so that the replies that used them still show the values. A chat without the list keeps nothing; one
// that came with something else than a list of texts (a file of chats) keeps what is a text in it.
const KEEP_NONE = new Set();
const keepList = chat => chat && Array.isArray(chat.maskKeep) ? chat.maskKeep.filter(v => typeof v === 'string' && v) : [];
const keepOf = chat => { const list = keepList(chat); return list.length ? new Set(list.map(v => v.toLowerCase())) : KEEP_NONE; };
// What masking a text in a chat depends on, as a short key: its map (how many entries, the newest one), the words it
// hides and the values it sends as they are. Under the same key a text is masked as it was before, so a copy masked
// then can be used again: the sandbox keeps its files by it (sandbox/tool.js), which would otherwise mask every file
// again for every command.
export const maskState = chat => {
  const keys = Object.keys((chat && chat.maskMap) || {});
  return `${keys.length}|${keys[keys.length - 1] || ''}|${chat ? textMark(hiddenWords(chat).join('\n')) : ''}|${chat ? textMark([...keepOf(chat)].join('\n')) : ''}`;
};
// How a text of a chat is masked (features/mask-rules.js maskWith), with what it keeps of the chat's map and words to
// do that fast: one for each chat, only in this page.
const MASKERS = new WeakMap();
const maskerOf = chat => { let m = MASKERS.get(chat); if (!m) MASKERS.set(chat, m = masker()); return m; };
// The words a chat hides as names: yours, those the local model found in it, those of your own texts (hiddenWords).
const wordsOf = chat => [...(S.mask.words || []), ...(chat.maskWords || []), ...ownWords(chat)];
export function maskText(chat, text) {
  if (!text) return text;
  return maskWith(maskerOf(chat), maskMap(chat), wordsOf(chat), text, keepOf(chat));
}
export const unmaskText = (chat, text) => { const map = chat && chat.maskMap; return map && text ? text.replace(PH_RE, ph => map[ph] || ph) : text; };
export const maskOn = (chat, prov) => !!(S.mask.on && prov !== 'local' && chat);
export function maskMessages(chat, prov, msgs) {                                   // walk any request shape and mask every text field
  // the instructions noted for this request go with it or with none: a note never waits for a later request
  const system = chat ? noted.get(chat) : undefined; if (chat) noted.delete(chat);
  if (!maskOn(chat, prov)) return msgs;
  const walk = v => typeof v === 'string' ? maskText(chat, v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'data' || k === 'image_url' || k === 'file_data' || k === 'source' ? x : walk(x)])) : v;
  const out = walk(msgs);
  keepSent(chat, prov, out, system);
  return out;
}
/* ---- what the chat sent under the mask ---- */
// The last request each chat sent under the mask, as the cloud model got it (a reply, an agent's turn, a canvas change,
// a work plan: every request goes through maskMessages once), for the panel's What the model received: { at, to,
// before, messages, system } (features/mask-rules.js sentView). Only in this page, by chat: never saved, never synced,
// and gone after a reload or a lock. system: the instructions that went with it, as its caller noted them (noteSent);
// an entry without them says that they are not shown.
let sentAs = new WeakMap();
const noted = new WeakMap();
// The masked instructions of the chat's next request: its caller notes them right before the request is masked, in the
// same run of the page's code, so that they cannot go with another request of the chat that is masked meanwhile (the
// agents of a round are asked at the same time).
export const noteSent = (chat, system) => { if (chat) noted.set(chat, String(system == null ? '' : system)); };
// A pull that brings another device's newer copy of a chat puts a new object in the list (core/sync.js takeChat): the
// last request goes over to it, or the panel would say that nothing was sent. By chat id, the chat object that holds it,
// weakly, so that a chat that goes takes its entry along.
const sentBy = new Map();
on('data-changed', () => sentBy.forEach((ref, id) => {
  const was = ref.deref(), now = app.chats.find(c => c.id === id);
  if (!was || !now || !sentAs.has(was)) sentBy.delete(id);
  else if (now !== was) { if (!sentAs.has(now)) sentAs.set(now, sentAs.get(was)); sentBy.set(id, new WeakRef(now)); }
}));
function keepSent(chat, prov, msgs, system) {
  sentAs.set(chat, { at: Date.now(), to: (PROVIDERS[prov] || {}).name || String(prov), ...sentView(msgs), ...(system !== undefined ? { system } : {}) });
  if (chat.id) sentBy.set(chat.id, new WeakRef(chat));
  // the panel of this chat shows it at once when it is open (an agent's turn while the reply is under way)
  const d = document.getElementById('maskSent');
  if (d && d.dataset.chat === chat.id && $('panel').open) fillSent(d, chat);
}
// Asks the local model which names appear in text: the names it found (where they occur in allowed, or else in text,
// however they are written, with whatever space in them, and the surname of a full name where it stands alone), or why
// it could not say (a key of WHY): no model, the server said no, an answer that is no list of names in one of the shapes
// that are read (features/mask-rules.js listIn), and not one of the few answers that there are none (saysNone). A list of
// other things than what stands in the text is no answer either. A list cut off at its end, with anything else in the
// answer around it, or with an item that is no name of the text in a fixed shape (itemRead), gives the names it holds
// whole, marked cut: the text counts as not read. A text it could not say anything about stays unread. Its answer may
// be as long as a list of all the names in a piece, and a model that thinks first gets room for that too. again: its last answer about this text could not be read, so it is asked to give the
// list alone (NAMES_AGAIN).
async function namesFrom(text, signal, allowed, again) {
  const model = routerModel(); if (!model) return 'none';
  if (!text.trim()) return [];
  const part = text.slice(0, PART), once = limit => ask('local', { model, system: again ? NAMES_AGAIN : NAMES_PROMPT, text: part + (/qwen/i.test(model) ? ' /no_think' : ''), limit, temperature: 0, signal });
  let got, room = ROOM;
  try { got = await once(room); }
  catch (e) {
    if (!e.status) throw e;
    // A server with a small context refuses a request whose text and room for the answer do not fit in it together
    // (vLLM says 400, TGI 422): it is asked once more with room for about as many names as the text could hold.
    if (![400, 413, 422].includes(e.status)) return 'error';
    room = Math.min(ROOM, 300 + Math.ceil(part.length / 4));
    try { got = await once(room); } catch (e2) { if (e2.status) return 'error'; throw e2; }
  }
  // An answer that used all the room it had was cut off, whatever its shape: it is no list of all the names.
  const t = got.text, full = !!(got.usage && got.usage.out >= room);
  const list = listIn(t), src = allowed || text, where = flat(src);
  // a name of any length: a long one (an association, an address) that stands in the text is hidden whole
  const others = list ? list.names : [], memo = new Map(), namesOf = x => { if (!memo.has(x)) memo.set(x, namesAs(x, src, where, others)); return memo.get(x); };
  const names = xs => { const found = [...new Set(xs.flatMap(namesOf))].filter(x => x.trim().length > 1); return [...found, ...alsoSurnames(found, src)]; };
  // One of the few answers that there are none counts as read; any other answer with no list is no usable answer.
  if (!list) return !saysNone(t) ? 'useless' : full ? Object.assign([], { cut: true, sure: [] }) : [];
  const found = names(list.names);
  // A list is all of the names only when each of its items is read: a name the text writes, as it is or otherwise (then
  // with only the characters of a name: not '<b>', '(…)' or '[...]'), alone or with a kind of the fixed set in a fixed
  // shape ('Sofie Janssens (person)', 'Person: Sofie Janssens', 'Jan: tenant', 'Tom Maes - landlord', 'Tom Maes, the
  // landlord'), and of which a name is hidden. Any other item makes it cut: a note that it goes on ('among others', 'et
  // al.', 'Note: there may be more names'), also one the text writes as well ('Write to Sofie, Tom and the others'), as
  // its words only say there are more (features/mask-rules.js isFiller) and the text does not write it as a name
  // (asName and lowNear: 'An', 'Else' are names where a word in small letters stands next to them; in a text in capitals
  // or a heading in title case 'THE OTHERS', 'And Others' are not), or as they end it ('Tom Maes and the others', 'Tom Maes, among others'), a name the
  // answer was cut off in ('Els Pe'), one the text does not write so ('Sophie Janssens', 'S. Janssens', 'Janssens,
  // Sofie'), one it does not write at all, or a name that is a word for what a name is, given with what it is ('Per:
  // person'), of which namesAs hides nothing.
  const noName = y => isFiller(y) && !(!/\s/.test(y.trim()) && asName(src, y, true) && lowNear(src, y));
  const inText = y => {
    y = y.trim().replace(/^[*_`"'“”‘’]+|[*_`"'“”‘’]+$/g, ''); const parts = y.split(TAIL);
    return y.length > 1 && !noName(y) && !(parts.length > 1 && noName(parts[parts.length - 1]))
      && (standsIn(where, y) || (/^[\p{L}\p{M}\p{N}\s.,'’‘\-‐–_&@/+#]+$/u.test(y) && writtenAs(src, y).length > 0));
  };
  const itemRead = x => {
    x = x.trim(); if (inText(x)) return true; let m;
    if ((m = /^(.+?)\s*\(([^()]+)\)$/.exec(x))) return isKind(m[2]) && itemRead(m[1]);
    if ((m = /^([^:]+?)\s*:\s+(.+)$/.exec(x))) return (isKind(m[1]) && itemRead(m[2])) || (isKind(m[2]) && inText(m[1]));
    if ((m = /^(.+?)(?:\s+[-–—]\s+|\s*,\s+)(.+)$/.exec(x))) return isKind(m[2]) && inText(m[1]);
    return false;
  };
  // An item that holds more than one name, or a name and more around it ('Sofie Janssens and Tom Maes', 'owner (Tom
  // Maes)'), is hidden where it stands whole. A part of it (the name in it, nameIn) that the text also writes where no
  // name found stands around all of it, as it is or as the text writes it otherwise (which the mask hides as well:
  // carried), and that is no kind and no word that only says there are more, would not be hidden: it makes the list cut.
  // A shorter name in the part ('Maes' of 'Tom Maes') does not hide all of it.
  let spans = null;
  const spansOf = () => spans || (spans = [...new Set(found.flatMap(n => [n, ...writtenAs(src, n)]).map(flat))]
    .flatMap(f => { const out = []; for (let k = where.indexOf(f); k >= 0; k = where.indexOf(f, k + 1)) out.push([k, k + f.length]); return out; }));
  const covered = (i, len) => spansOf().some(([a, b]) => a <= i && b >= i + len);
  const shows = p => [...new Set([p, ...writtenAs(src, p)].map(flat))]
    .some(v => [...where.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(v)}(?=s?(?![\\p{L}]))`, 'gu'))].some(m => !covered(m.index, v.length)));
  const alone = x => { const parts = String(x).split(PARTS); return parts.length > 1
    && parts.filter((p, k) => !parts.slice(0, k).some(q => /\p{N}/u.test(q))).map(nameIn).filter(p => p && p.length > 1 && p !== String(x).trim() && !isKind(p) && !noName(p)).some(shows); };
  const partsOf = x => String(x).split(PARTS).map(nameIn).filter(p => p && p.length > 1 && !isKind(p) && !noName(p));
  const read = x => itemRead(x) && namesOf(x).length > 0 && !alone(x);
  // A list that is cut gives the names it holds, and (sure) the names of its items that are read and the name parts of
  // those that are not ('Sofie Janssens and Tom Maes'), which the answer the second time must not leave out; and how
  // many items it had (said), so that an empty answer the second time is no answer (readForNames). An address is not
  // split after its house number: of 'Kerkstraat 12, Gent' the town is part of the address (alone).
  const cut = () => Object.assign(found, { cut: true, sure: Object.assign(names(list.names.filter(x => x.trim().length > 1).flatMap(x => read(x) ? [x] : partsOf(x))), { said: list.names.length }) });
  if (list.cut || full) return cut();
  // A loose list (not an array of strings) of which nothing stands in the text is a list of something else.
  if (list.loose && list.names.length && !found.length) return 'useless';
  return list.names.some(x => x.trim().length > 1 && !read(x)) ? cut() : found;
}
// Where an item holds more than one name, or a name and a note ('Tom Maes and the others', 'Tom Maes, among others',
// 'owner (Tom Maes)').
const TAIL = /\s+(?:and|en|et|und|&)\s+|\s*[,;]\s+|\s+[-–—]\s+/i, PARTS = new RegExp(`${TAIL.source}|\\s*[()]\\s*`, 'i');
// The forms of a name the local model gave in which it may stand in the text: as it gave it, without a note of what it
// is at the end ('Sofie Janssens (person)'), without a label in front ('Person: Sofie Janssens'), or without both, and
// without what is said of it after a dash, a comma or a colon ('Sofie Janssens - tenant', 'Sofie Janssens, the tenant',
// 'Sofie Janssens: person').
const head = y => y.split(/\s+[-–—]\s+|\s*[,;:]\s+/)[0];
const formsOf = x => { const bare = x.replace(/\s*\([^()]*\)\s*$/, ''), unlabel = y => y.replace(/^\s*[\p{L} ]{2,20}:\s+/u, ''); return [x, bare, unlabel(x), unlabel(bare), head(unlabel(bare)), head(bare)]; };
// A form stands in the text as a whole word, with an s or digits glued to its end as maskText hides it: 'Els Pe' of a
// list cut off is not 'Els Peeters'.
const standsIn = (where, f) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(flat(f))}(?=s?(?![\\p{L}]))`, 'u').test(where);
// A name as the text writes it: the longest form that stands in it as it is, or that the text writes otherwise, also
// without the marks on its letters (features/mask-rules.js writtenAs). Of 'Sofie Janssens: person' the name, not the
// word 'person'; of 'Kerkstraat 12, 9000 Gent' the whole address where the text writes it on two lines, not the part
// before the comma that stands in it as it is. With a form the text writes otherwise also the longest shorter form that
// is a part of it and that stands in the text, as it is or written otherwise, which the text may write alone as well: of
// 'Jan De Smet (CEO)', for a text that ends in 'Jan De Smet' and 'CEO' on two lines, also 'Jan De Smet' where it stands
// on its own, and of 'Jose Garcia (CEO)' 'José García'; 'Kerkstraat 12' where the street stands without the town. Never
// what is said of the name, which is no part of it: of 'Zoe Peeters: tenant' for 'Zoë Peeters is the tenant', not the
// word 'tenant', and of 'Person: Zoe Peeters' not 'Person'. A form that is a part of the item and a kind
// (features/mask-rules.js isKind) is never a name, also when it is longer than the name: of 'Jan: tenant' 'Jan', of
// 'Organisation: VZW De Hoop' 'VZW De Hoop'. The whole item is a name also when it is such a word, where the text
// writes it as a name (features/mask-rules.js asName): the first name Per, the name Loc, a bar called The Place; not 'the
// landlord', and not 'Per' in a text that also says 'per month'. Such a word is a name only where another item of the
// list holds it ('Per' next to 'Per Olsen'), or the text writes it with a capital away from the start of a sentence or a
// line and never right after an article: the defined terms of a lease ('the "Landlord"') and labels at the start of a
// line ('Landlord: Tom Maes') are words. A form that stands in the text as it is, with what it
// is ('Sofie Janssens (tenant)', 'Naam: Sofie Janssens', 'Tom Maes, de verhuurder'), gives the name in it (nameIn), also
// where the text writes the name on its own, and never what it is; none when that name is a word for what a name is as
// well. When what it is that nameIn takes off is itself written as a name ('Olsen, Per' for a text that says 'Per
// pays'), the whole form is hidden as well. The shorter forms are looked for each in the last one taken: of 'Person: Jose Garcia (CEO)', for a text that
// writes 'Person: José García (CEO)' and 'Jose Garcia', both, down to the plain name where it stands as it is.
const namesAs = (x, src, where, others = []) => {
  const whole = String(x).trim();
  const inOther = others.some(o => String(o).trim() !== whole && new RegExp(`(?<![\\p{L}\\p{N}])${esc(whole)}(?![\\p{L}\\p{N}])`, 'iu').test(String(o)));
  const kindName = asName(src, whole) && (inOther || (asName(src, whole, true) && !afterArticle(src, whole)));
  const forms = [...new Set(formsOf(String(x)))].filter(f => f.trim().length > 1 && (!isKind(f) || (f.trim() === whole && kindName)))
    .sort((a, b) => b.length - a.length);
  for (const [k, f] of forms.entries()) {
    if (standsIn(where, f)) {
      const p = nameIn(f); if (p === null) return [];
      const off = p === f.trim() ? [] : f.replace(p, ' ').split(/[\s,:;()\-–—]+/).filter(Boolean);
      return off.some(w => /^\p{Lu}\p{Ll}+$/u.test(w) && isKind(w) && asName(src, w, true)) ? [f, p] : [p];
    }
    const w = writtenAs(src, f);
    if (!w.length) continue;
    const out = [...w]; let last = f;
    for (const g of forms.slice(k + 1)) {
      if (!flat(last).includes(flat(g))) continue;
      if (standsIn(where, g)) { out.push(g); break; }
      const v = writtenAs(src, g).filter(y => !out.includes(y));
      if (v.length) { out.push(...v); last = g; }
    }
    return [...new Set(out)];
  }
  return [];
};
// The words to always hide, in the editor. save gets the words as they are saved: the menu saves them at once, a row of
// Settings as a change of Settings, with Undo.
function editWords(save = words => { S.mask.words = words; saveSettings(); renderModes(); }) {
  openEditor({ title: 'Words to always hide', saveLabel: 'Save', values: { words: S.mask.words.join('\n') },
    fields: [{ id: 'words', label: 'One per line', type: 'textarea', placeholder: 'Jan Peeters\nAcme\nProject Falcon', help: 'These are replaced by ⟦NAME-n⟧ in everything sent to a cloud model, and put back in the answers you see.' }],
    onSave: v => save(v.words.split('\n').map(x => x.trim()).filter(Boolean)) });
}
// Its menu: the mask and the reading for names are switches; without a local model that line leads to connecting one.
// With a chat open, its last line opens the panel of what that chat hides.
export function openMaskMenu() {
  const local = ready('local'), chat = current(), n = chat ? hiddenRows(chat.maskMap).length : 0;
  subMenu([
    { label: 'Privacy mask', sub: 'Hide names, companies, e-mails, phone, company and account numbers from cloud models, also inside PDFs', icon: I.shield, on: !!S.mask.on, run: () => { S.mask.on = !S.mask.on; saveSettings(); renderModes(); openMaskMenu(); } },
    local ? { label: 'Let your local model spot names', sub: 'It reads each message first and adds the names it finds', icon: I.leaf, on: !!S.mask.detect, run: () => { S.mask.detect = !S.mask.detect; saveSettings(); openMaskMenu(); } }
      : { label: 'Let your local model spot names', sub: 'Needs a local model', icon: I.leaf, dialog: true, run: () => openKeyFor('local') },
    { label: 'Words to always hide', sub: S.mask.words.length ? S.mask.words.slice(0, 5).join(', ') + (S.mask.words.length > 5 ? '…' : '') : 'Names, companies, project code names…', icon: I.pen, dialog: true, run: () => editWords() },
    ...(chat ? [{ label: 'Hidden in this chat', sub: n ? `${n} value${n === 1 ? '' : 's'}` : 'Nothing yet', icon: I.list, dialog: true, run: () => openMaskPanel(chat) }] : []),
  ], { note: 'The real values stay in this browser; cloud models only see placeholders and are told to keep them as they are. PDFs are read on your device and sent as masked text; images are not sent while the mask is on. The connection itself is already encrypted (HTTPS). Local models see the real text.'
    + (chatHasDevice(chat) ? ' ' + MASK_DEVICE_NOTE : '') });          // a paired device: what the mask cannot promise there (paired/words.js)
}
// The line of the + menu that opens the menu above.
export const maskEntry = () => ({ label: 'Privacy mask', sub: 'Cloud models see ⟦NAME-1⟧ instead of real names', icon: I.shield, right: S.mask.on ? 'On' : '', menu: true, run: openMaskMenu });
// Privacy mask as a pill.
export const maskPill = () => S.mask.on && { text: 'Privacy mask', title: 'Names, e-mails, numbers and your own words are replaced before anything goes to a cloud model', remove() { S.mask.on = false; saveSettings(); renderModes(); } };
// The line of a chat's menu (main.js setChatMenu) that opens the panel of what the chat hides, named as the line of the
// mask's menu and the panel are. A chat shows it while the mask is on or while it hides a value; else it has no line.
export const maskPanelEntry = c => (S.mask.on || maskCount(c) ? { label: 'Hidden in this chat', icon: I.list, dialog: true, run: () => openMaskPanel(c) } : null);
// The values a chat hides: the entries of its map, less those it sends as they are (maskKeep), so that the step of the
// mask (maskLabel) never says that it masked a value that went out as it is.
export function maskCount(chat) {
  if (!chat || !chat.maskMap) return 0;
  const keep = keepOf(chat);
  return keep.size ? Object.values(chat.maskMap).filter(v => typeof v !== 'string' || !keep.has(v.toLowerCase())).length : Object.keys(chat.maskMap).length;
}
/* ---- the panel of what a chat hides ---- */
// Hidden in this chat: each placeholder of the chat's map with the real value it stands for, which only this device
// shows (as text, never as markup), and ways to send a value as it is (maskKeep) or to hide more words in this chat
// (its maskWords), from the next message on; under them What the model received. Each change saves the chat and draws
// the panel again, with the focus on the row it was on and the fold as it was. It works on the chat as the list has it
// now: a pull can put a new copy there while it is open. The menu of a chat in the list opens it for that chat while
// another one is open (main.js setChatMenu): then it says which chat it shows first. For a screen reader the rows are a
// list, and each button names the value it is for. focus: the placeholder of a row, a word that waits, or 'maskAlso'.
const chatNow = chat => app.chats.find(c => c.id === chat.id) || chat;
export function openMaskPanel(chat, focus = '') {
  const c = chatNow(chat), was = document.getElementById('maskSent');
  const unfolded = !!(was && was.open && was.dataset.chat === c.id && $('panel').open);
  openPanel('Hidden in this chat', b => {
    const note = t => { const p = el('p', 'pn-note'); p.textContent = t; b.appendChild(p); return p; };
    if (c.id !== app.currentId) note(`In the chat “${c.title || 'New chat'}”.`);
    note('The real values stay on this device. Cloud models see the placeholders. Changes apply from the next message on.');
    if (!S.mask.on) note('The privacy mask is off now, so cloud models get the real values until it is on again.');
    const rows = hiddenRows(c.maskMap, keepOf(c));
    if (rows.length) { const list = el('div', 'mask-rows'); list.setAttribute('role', 'list'); rows.forEach(r => list.appendChild(hiddenRow(c, r))); b.appendChild(list); }
    else note('Nothing is hidden in this chat yet.');
    const waits = waitingWords(c, rows);
    if (waits.length) {
      note('Hidden from the next message on, once a text holds them:');
      const list = el('div', 'mask-rows mask-waiting'); list.setAttribute('role', 'list');
      waits.forEach((w, i) => list.appendChild(waitingRow(c, w, waits[i + 1] || waits[i - 1] || 'maskAlso')));
      b.appendChild(list);
    }
    b.appendChild(sentFold(c, unfolded));
    const foot = el('div', 'pn-foot'), also = pbtn('Also hide…', () => alsoHide(c)); also.id = 'maskAlso';
    foot.appendChild(also); b.appendChild(foot);
  });
  const body = $('pnBody'), to = focus && ([...body.querySelectorAll('.mask-row')].find(r => r.dataset.key === focus)
    || [...body.querySelectorAll('.mask-wait')].find(r => r.dataset.word === focus));
  if (to) to.querySelector('button').focus();
  else if (focus === 'maskAlso') $('maskAlso').focus();
}
// Also hide…'s trace: the words of this chat (its maskWords) that no row holds yet, as a word gets its placeholder only
// once a text that is sent holds it. Without them the panel would look the same after Also hide…, and a word added by
// mistake could not be seen or taken back. A word every chat hides (Words to always hide) is changed in Settings, so it
// is not one of them.
const flatWord = w => w.trim().replace(/\s+/g, ' ').toLowerCase();
function waitingWords(c, rows) {
  const held = new Set([...rows.map(r => flatWord(r.real)), ...(S.mask.words || []).filter(w => typeof w === 'string').map(flatWord)]), out = [];
  for (const w of Array.isArray(c.maskWords) ? c.maskWords : []) {
    if (typeof w !== 'string' || w.trim().length < 2 || held.has(flatWord(w))) continue;
    held.add(flatWord(w)); out.push(w);
  }
  return out;
}
// A word that waits: the word and Do not hide this, which takes it out of the chat's words again; the focus goes to the
// word after it, or Also hide… when it was the last (next).
function waitingRow(chat, word, next) {
  const row = el('div', 'pn-row mask-wait'), main = el('div', 'pn-main'), value = el('b', 'mask-value');
  row.setAttribute('role', 'listitem'); row.dataset.word = word; value.textContent = word; main.appendChild(value);
  const acts = el('div', 'pn-acts'), btn = pbtn('Do not hide this', () => takeBack(chat, word, next));
  btn.setAttribute('aria-label', `Do not hide this: ${word}`);
  acts.appendChild(btn); row.append(main, acts);
  return row;
}
function takeBack(chat, word, next) {
  const c = chatNow(chat), low = flatWord(word);
  c.maskWords = (Array.isArray(c.maskWords) ? c.maskWords : []).filter(w => typeof w !== 'string' || flatWord(w) !== low);
  saveChats();
  openMaskPanel(c, next);
}
// What the model received: the last request the chat sent under the mask (sentAs), as the cloud model got it, in a fold
// that is closed when the panel opens. Its texts are shown as text, never as markup; a picture or a file by its name.
function sentFold(chat, open) {
  const d = el('details', 'mask-sent'), sum = el('summary');
  d.id = 'maskSent'; d.dataset.chat = chat.id; d.open = open; sum.textContent = 'What the model received';
  d.appendChild(sum); fillSent(d, chat);
  return d;
}
const ROLES = { user: 'User', assistant: 'Assistant', system: 'System', tool: 'Tool' };
const sentPart = (label, text) => { const box = el('div', 'mask-sent-msg'), role = el('b', 'mask-sent-role'), pre = el('pre', 'mask-sent-text'); role.textContent = label; pre.textContent = text; box.append(role, pre); return box; };
// Of the chat as the list has it now and the chat the panel was opened for, the newer entry: a pull can put a new copy
// of the chat in the list while the panel is open.
const sentOf = chat => { const a = sentAs.get(chatNow(chat)), b = sentAs.get(chat); return !a ? b : !b || a.at >= b.at ? a : b; };
function fillSent(d, chat) {
  const had = d.contains(document.activeElement) && document.activeElement.tagName !== 'SUMMARY';
  [...d.children].forEach(x => { if (x.tagName !== 'SUMMARY') x.remove(); });
  const body = el('div', 'mask-sent-body'), e = sentOf(chat);
  const note = t => { const p = el('p', 'mask-sent-note'); p.textContent = t; body.appendChild(p); };
  if (!e) note('Nothing was sent under the mask since this page was loaded.');
  else {
    note(`Sent to ${e.to} at ${new Date(e.at).toLocaleTimeString()}.`);
    if (e.system === undefined) note('The instructions that went with it are not shown here.');
    else if (!e.system) note('No instructions were sent along.');
    else body.appendChild(sentPart('Instructions', e.system));
    if (e.before) note(`${e.before} earlier message${e.before === 1 ? ' is' : 's are'} not shown.`);
    e.messages.forEach(m => body.appendChild(sentPart(ROLES[m.role] || m.role || 'Message', m.text)));
  }
  d.appendChild(body);
  // what had the focus in the fold went with what it showed
  if (had) d.querySelector('summary').focus();
}
// A row: the real value, its placeholder under it, and the one button, whose name for a screen reader is what it says
// and the value it is for, as each row's button says the same.
function hiddenRow(chat, r) {
  const row = el('div', 'pn-row mask-row' + (r.kept ? ' is-kept' : '')), main = el('div', 'pn-main');
  const value = el('b', 'mask-value'), line = el('span'), ph = el('code', 'mask-ph');
  row.setAttribute('role', 'listitem'); row.dataset.key = r.ph; value.textContent = r.real; ph.textContent = r.ph;
  line.appendChild(ph); main.append(value, line);
  if (r.kept) { const kept = el('span', 'mask-kept'); kept.textContent = 'Sent as it is'; main.appendChild(kept); }
  const label = r.kept ? 'Hide again' : 'Do not hide this', acts = el('div', 'pn-acts'), btn = pbtn(label, () => keepValue(chat, r.real, !r.kept, r.ph));
  btn.setAttribute('aria-label', `${label}: ${r.real}`);
  acts.appendChild(btn); row.append(main, acts);
  return row;
}
// Do not hide this (kept) and Hide again: the value, in whatever case it was written, joins the chat's maskKeep or
// leaves it. A chat that keeps nothing goes without the list, as before.
function keepValue(chat, real, kept, focus) {
  const c = chatNow(chat), low = real.toLowerCase(), others = keepList(c).filter(v => v.toLowerCase() !== low);
  setKeep(c, kept ? [...others, real] : others);
  saveChats();
  openMaskPanel(c, focus);
}
const setKeep = (c, list) => { if (list.length) c.maskKeep = list; else delete c.maskKeep; };
// Also hide…: more words this chat hides as names, one per line, as in Words to always hide. A word it sent as it is
// is hidden again.
function alsoHide(chat) {
  openEditor({ title: 'Also hide in this chat', saveLabel: 'Hide', values: { words: '' },
    fields: [{ id: 'words', label: 'One per line', type: 'textarea', placeholder: 'Jan Peeters\nAcme\nProject Falcon',
      help: 'These are replaced by ⟦NAME-n⟧ in what this chat sends to a cloud model, from the next message on.' }],
    onSave: v => {
      const words = v.words.split('\n').map(x => x.trim()).filter(Boolean);
      // the mask hides no word of one character (mask-rules.js wordsOf): saying so beats a word that is never hidden
      if (words.some(w => w.length < 2)) return ['words', 'A word to hide needs at least two characters.'];
      if (!words.length) return;
      // a word the chat hides already, in whatever case, is not added twice
      const c = chatNow(chat), had = Array.isArray(c.maskWords) ? c.maskWords : [], known = new Set(had.map(w => String(w).toLowerCase())), added = [];
      for (const w of words) if (!known.has(w.toLowerCase())) { known.add(w.toLowerCase()); added.push(w); }
      c.maskWords = [...had, ...added];
      const low = new Set(words.map(w => w.toLowerCase()));
      setKeep(c, keepList(c).filter(x => !low.has(x.toLowerCase())));
      saveChats();
      openMaskPanel(c);
      toast(words.length === 1 ? 'Hidden in this chat from the next message on' : `${words.length} words hidden in this chat from the next message on`);
    } });
}
/* ---- its part of Settings (Modes › Privacy mask): the same switches as its menu, and the words to always hide ---- */
const ON = { label: 'Privacy mask', el: { id: 'maskOn' }, get: () => !!S.mask.on, set: v => { S.mask.on = !!v; renderModes(); } };
const DETECT = { label: 'Let your local model spot names', el: { id: 'maskDetect' }, get: () => !!S.mask.detect, set: v => { S.mask.detect = !!v; } };
const WAIT = { label: 'Wait for your local model', el: { id: 'maskWait' }, get: waitSecs, set: v => { S.mask.wait = v; } };
const WORDS = { label: 'Words to always hide', el: { id: 'maskWords' }, get: () => S.mask.words.slice(), set: v => { S.mask.words = v; renderModes(); } };
const wordCount = () => { const n = S.mask.words.length; return n ? `${n} word${n === 1 ? '' : 's'}` : 'None yet'; };
function fillMask(box) {
  box.textContent = '';
  const on = switchEl({ id: 'maskOn', checked: !!S.mask.on, onChange: v => saveSetting(ON, v) });
  box.appendChild(settingRow({ name: 'Privacy mask', desc: 'Cloud models see ⟦NAME-1⟧ instead of names, companies, e-mails, phone and account numbers, also inside PDFs.', control: on }).row);
  box.appendChild(ready('local')
    ? settingRow({ name: 'Let your local model spot names', desc: 'It reads each message first and adds the names it finds.', sub: on,
      control: switchEl({ id: 'maskDetect', checked: !!S.mask.detect, onChange: v => saveSetting(DETECT, v) }) }).row
    : settingRow({ name: 'Let your local model spot names', desc: 'Needs a local model.', sub: on, control: { label: 'Connect', id: 'maskConnect', run: () => openKeyFor('local') } }).row);
  if (ready('local')) box.appendChild(settingRow({ name: 'Wait for your local model', sub: on,
    desc: 'How long it may take to look for names. When it does not finish, or cannot be reached, nothing is sent and the reply says so, with Retry.',
    control: selectEl({ id: 'maskWait', value: waitSecs(), options: WAITS, onChange: v => saveSetting(WAIT, v) }) }).row);
  box.appendChild(settingRow({ name: 'Words to always hide', desc: wordCount(),
    control: { label: 'Edit', id: 'maskWords', run: () => editWords(words => { saveSetting(WORDS, words); const d = document.getElementById('maskWords-d'); if (d) d.textContent = wordCount(); }) } }).row);
}
export const maskSettings = { box: 'setMask', holds: [/^mask/], fill: fillMask };
