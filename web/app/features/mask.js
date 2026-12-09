// The privacy mask: private values are replaced before a message leaves this device, and put back in the reply.
import { I } from '../core/icons.js';
import { ready, S } from '../core/settings.js';
import { unb64 } from '../core/vault.js';
import { saveSettings } from '../core/save.js';
import { ask } from '../chat/api.js';
import { routerModel } from '../chat/router.js';
import { loadScript } from '../files/libs.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

if (!S.mask || typeof S.mask !== 'object') S.mask = { on: false, words: [], detect: true };
export const MASK_HINT = 'Privacy: some values in this conversation are replaced by placeholders such as ⟦NAME-1⟧ or ⟦EMAIL-2⟧. Each placeholder stands for one consistent real value (a name, e-mail address, phone number, IP address, account number or other private term). Reason about them as if they were the real values and copy every placeholder into your answer exactly as written, character for character; never invent or alter one.';
const MASK_RE = [
  ['EMAIL', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['IBAN', /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g],
  ['IP', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ['PHONE', /(?:(?<=\s)|^)(?:\+\d{1,3}[\s.-]?)?(?:\(?0?\d{1,4}\)?[\s.-]?)\d{2,4}(?:[\s.-]?\d{2,4}){1,3}\b/g],
];
MASK_RE.unshift(
  ['VAT', /\b[A-Z]{2}\s?0?\d{3}[.\s]?\d{3}[.\s]?\d{3}\b/g],                              // BE 0123.456.789 and similar VAT numbers
  ['COMPANYNR', /\b0\d{3}\.\d{3}\.\d{3}\b/g],                                             // Belgian company number (KBO)
  ['ORG', /\b(?:[A-Z][\p{L}\p{N}&'-]*\s+){1,4}(?:BV|NV|BVBA|CommV|VZW|VOF|SRL|SA|SPRL|GmbH|AG|Ltd|LLC|Inc|BV\.|N\.V\.|B\.V\.)(?![\p{L}\p{N}])/gu],
);
const PH_RE = /⟦[A-Z]+-\d+⟧/g;
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let pdfWorker = null;
const withTimeout = (promise, ms, what) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(what + ' took too long')), ms))]);
const limitSignal = (signal, ms) => AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : signal;
export async function pdfText(b, progress) {                                             // read a PDF's text on this device (cached on the block)
  if (typeof b.localText === 'string') return b.localText;
  await loadScript(PDFJS + 'pdf.min.js');
  if (!pdfWorker) {                                                               // a worker from another site is blocked, so run it from a blob
    try { const code = await (await fetch(PDFJS + 'pdf.worker.min.js')).text(); pdfWorker = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })); }
    catch { pdfWorker = PDFJS + 'pdf.worker.min.js'; }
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
// With the mask on, a chat is sent with its PDFs as (masked) text and without images.
export async function maskFiles(chat, sendChat, progress) {
  let changed = false;
  const messages = await Promise.all(sendChat.messages.map(async m => {
    if (m.role !== 'user' || !(m.content || []).some(b => b.type === 'document' || b.type === 'image')) return m;
    changed = true;
    const content = [];
    for (const b of m.content) {
      if (b.type === 'document') {
        let t = ''; try { t = await pdfText(b, progress); } catch (e) { console.warn('pdf text', e); }
        content.push({ type: 'text', fileName: b.fileName, text: t.replace(/--- page \d+ ---/g, '').trim()
          ? `<file name="${b.fileName || 'document.pdf'}" note="PDF text read on the user's device; private values replaced">\n${t}\n</file>`
          : `[The PDF "${b.fileName || 'document.pdf'}" was not sent: the privacy mask is on and this PDF has no readable text (probably a scan).]` });
      } else if (b.type === 'image') content.push({ type: 'text', fileName: b.fileName, text: `[The image "${b.fileName || 'image'}" was not sent: the privacy mask is on and images can't be masked.]` });
      else content.push(b);
    }
    return { ...m, content };
  }));
  return changed ? { ...sendChat, messages } : sendChat;
}
/* ---- names ---- */
// Under the mask the local model reads for names, before it leaves this computer, all that goes to a service and was
// not written there under the mask: every message of the user and every reply that did not come back under the mask
// (one written on this computer, one written while the mask was off, a work plan), the files of the user, and what
// goes along with them (your own instructions, what is remembered, the canvas, passages of project files, what a
// command printed). A message keeps a mark of the text that was read (namesRead, a short hash), a text that goes along
// its mark in chat.namesSeen, a file how far it was read (namesUpTo, namesRead); each is read again only when it
// changes, also after the page is loaded again.
const PART = 6000, OVERLAP = 100, SEEN = 400, WHOLE = 12000;
const textMark = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return t.length.toString(36) + '.' + (h >>> 0).toString(36); };
// What is read of a message: its text, and the names of its pictures and PDFs, which go out with it under the mask
// ('[The image "…" was not sent …]', <file name="…">). A text file has its name in its own text; a page from the web
// is named by its address, which stands in the message itself.
const namesText = m => (m.content || []).map(b => b.type === 'text' ? (b.fileName ? null : b.text) : (b.type === 'image' || b.type === 'document') && b.fileName && !b.web ? b.fileName : null).filter(x => x != null).join('\n');
const readable = m => !!m && !m.pending && (m.role === 'user' || (m.role === 'assistant' && !m.masked));
const unreadForNames = msgs => msgs.filter(m => readable(m) && namesText(m).trim() && m.namesRead !== textMark(namesText(m)));
// A text in pieces as long as the local model reads at once. They overlap a little: a name cut at the end of one
// piece is whole at the start of the next.
const pieces = t => { const out = []; for (let i = 0; ; i += PART - OVERLAP) { out.push(t.slice(i, i + PART)); if (i + PART >= t.length) return out; } };
// The parts the local model reads: what is short goes together, up to PART characters. A part knows the things it
// holds a piece of; a thing is read once all its pieces are (left counts them down).
function partsOf(things) {
  const parts = []; let part = null;
  for (const th of things) {
    const ps = pieces(th.text); th.left = ps.length;
    for (const p of ps) {
      if (!part || part.text.length + 2 + p.length > PART) parts.push(part = { text: '', of: [] });
      part.text += (part.text ? '\n\n' : '') + p; part.of.push(th);
    }
  }
  return parts;
}
// Why the local model did not read all it was given, as the step says it. After the first three nothing more is asked.
const WHY = { slow: 'was too slow', away: 'could not be reached', none: 'is not loaded', error: 'gave an error', useless: 'gave no usable answer' };
const STOPS = new Set(['slow', 'away', 'none']);
const noteOf = (why, read) => why ? `your local model ${why}, so ${read ? 'the built-in patterns covered the rest' : 'only the built-in patterns were used'}` : '';
// The replies (by their signal) on which the local model was too slow once: later readings for the same reply do not
// wait for it again.
const tooSlow = new WeakSet();
const keepNames = (chat, found) => { if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])]; };
// Has the local model read what goes to a service and was not read yet. msgs: messages; the newest message of the user
// is read first and on its own, then the texts, then the other messages, newest first. texts: what goes along with
// them (keep: false for what goes out only once, so that its marks are not kept). files: also the files of the user in
// the chat. One time limit for the messages and texts, one for the files. say(what) tells what it is reading. Gives the
// note for the step: '' when all was read, else what was not and why. Stop (the signal) ends it at once; nothing else
// makes it fail.
export async function readForNames(chat, signal, { msgs = [], texts = [], files = false, say = null, reading = 'your local model looks for names', keep = true } = {}) {
  if (!chat || !S.mask.detect || !ready('local')) return '';
  signal = signal || new AbortController().signal;
  const tally = { read: 0, why: '', slow: false, gone: false }, seen = new Set(chat.namesSeen || []);
  const unread = unreadForNames(msgs), newest = chat.messages.filter(m => m.role === 'user').pop();
  const message = m => { const text = namesText(m); return { text, done() { m.namesRead = textMark(text); } }; };
  const own = [...new Set(texts.filter(t => t && t.trim()).flatMap(pieces))].filter(p => !seen.has(textMark(p))).map(p => ({ text: p, done() {
    if (keep) chat.namesSeen = [...(chat.namesSeen || []).filter(x => x !== textMark(p)), textMark(p)].slice(-SEEN);
  } }));
  const parts = [unread.includes(newest) ? [message(newest)] : [], own, unread.filter(m => m !== newest).reverse().map(message)].flatMap(partsOf);
  if (tooSlow.has(signal)) return parts.length ? noteOf(WHY.slow, 0) : '';
  if (parts.length) {
    if (say) say(reading);
    const limit = limitSignal(signal, 45000);
    for (const part of parts) {
      const got = await attempt(part.text, limit, signal);
      if (typeof got === 'string') { if (tells(tally, got)) break; continue; }
      keepNames(chat, got); tally.read++;
      part.of.forEach(th => { if (--th.left === 0) th.done(); });
    }
  }
  if (files && !tally.gone) await readFiles(chat, signal, tally, say);
  if (tally.slow) tooSlow.add(signal);
  return noteOf(tally.why, tally.read);
}
// Notes why a text was not read; true when nothing more should be asked. That reason is the one the step gives, as it
// stands for all that was left.
function tells(tally, why) {
  if (STOPS.has(why) || !tally.why) tally.why = WHY[why];
  if (why === 'slow') tally.slow = true; else if (STOPS.has(why)) tally.gone = true;
  return STOPS.has(why);
}
// One request to the local model: the names it found, or why it did not read the text (a key of WHY).
async function attempt(text, limit, signal, allowed) {
  try { return await namesFrom(text, limit, allowed); }
  catch (e) { if (signal.aborted) throw e; return limit.aborted || e.name === 'TimeoutError' ? 'slow' : e.name === 'TypeError' ? 'away' : 'error'; }
}
// Finding names in a file: a short one is read as it is, like a message. In a long one the capitalised words and
// phrases are collected on this device, and the local model is asked which of them are names, in batches: much faster
// than letting it read every page. A long file without such words is read as it is too.
const CAND_RE = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&'.-]*(?:[ \t]+(?:(?:van|de|der|den|von|du|la|le|di|da|ten|ter|op)[ \t]+)*\p{Lu}[\p{L}\p{N}&'.-]*){0,3}/gu;
const candidatesIn = t => { const seen = new Set(); for (const m of t.matchAll(CAND_RE)) { const w = m[0].replace(/[.'-]+$/, ''); if (w.length > 2 && w.length < 60) seen.add(w); } return [...seen]; };
const batchesOf = words => { const out = []; let cur = [], len = 0; for (const w of words) { if (cur.length && (cur.length >= 400 || len + w.length + 1 > PART - 200)) { out.push(cur); cur = []; len = 0; } cur.push(w); len += w.length + 1; } if (cur.length) out.push(cur); return out; };
// The files of the user in the chat that were not read to the end: those of the newest message first, then those of
// earlier ones, also of turns that stayed on this computer; when the local model was too slow already, only those of
// the newest message. One time limit for all of them. A file the local model did not get through is read on from there
// the next time (namesUpTo); one it would not read does not hold back the others.
async function readFiles(chat, signal, tally, say) {
  const users = chat.messages.filter(m => m.role === 'user').reverse();
  let limit = null;
  for (const msg of tally.slow ? users.slice(0, 1) : users) {
    for (const b of msg.content || []) {
      const t = b.type === 'document' ? b.localText : b.type === 'text' && b.fileName ? b.text : '';
      if (!t || b.namesRead === true) continue;
      limit = limit || limitSignal(signal, 60000);
      const cands = candidatesIn(t), whole = t.length <= WHOLE || !cands.length, todo = whole ? pieces(t) : batchesOf(cands), name = b.fileName || 'the file';
      if (say) say(whole ? `your local model reads ${name} for names` : `your local model checks ${cands.length} possible names in ${name}`);
      for (let i = b.namesUpTo || 0; i < todo.length; i++) {
        // a name in the answer about a batch counts where it really occurs in the file
        const got = await attempt(whole ? todo[i] : `Candidate words and phrases found in a document, one per line:\n${todo[i].join('\n')}`, limit, signal, whole ? '' : t);
        if (typeof got === 'string') { if (tells(tally, got)) return; break; }
        keepNames(chat, got); tally.read++; b.namesUpTo = i + 1;
      }
      if ((b.namesUpTo || 0) >= todo.length) { b.namesRead = true; delete b.namesUpTo; }
    }
  }
}
const maskMap = chat => (chat.maskMap = chat.maskMap || {});
export function maskText(chat, text) {
  if (!text) return text;
  const map = maskMap(chat), back = {}; Object.entries(map).forEach(([ph, real]) => { back[real.toLowerCase()] = ph; });
  const next = kind => `⟦${kind}-${Object.keys(map).filter(k => k.startsWith('⟦' + kind + '-')).length + 1}⟧`;
  const put = (kind, real) => { const k = real.toLowerCase(); if (!back[k]) { const ph = next(kind); map[ph] = real; back[k] = ph; } return back[k]; };
  let out = text;
  const words = [...new Set([...(S.mask.words || []), ...(chat.maskWords || [])].map(w => w.trim()).filter(w => w.length > 1))].sort((a, b) => b.length - a.length);
  Object.entries(map).sort((a, b) => b[1].length - a[1].length).forEach(([ph, real]) => { out = out.split(real).join(ph); });         // already known values first
  MASK_RE.forEach(([kind, re]) => { out = out.replace(re, m => (kind === 'PHONE' && m.replace(/\D/g, '').length < 8) ? m : put(kind, m)); });
  words.forEach(w => { out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), () => put('NAME', w)); });
  return out;
}
export const unmaskText = (chat, text) => { const map = chat && chat.maskMap; return map && text ? text.replace(PH_RE, ph => map[ph] || ph) : text; };
export const maskOn = (chat, prov) => !!(S.mask.on && prov !== 'local' && chat);
export function maskMessages(chat, prov, msgs) {                                   // walk any request shape and mask every text field
  if (!maskOn(chat, prov)) return msgs;
  const walk = v => typeof v === 'string' ? maskText(chat, v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'data' || k === 'image_url' || k === 'file_data' || k === 'source' ? x : walk(x)])) : v;
  return walk(msgs);
}
// Asks the local model which names appear in text: the names it found (where they occur in allowed, or else in text,
// however they are written), or why it could not say (a key of WHY): no model, the server said no, an answer that is
// not a list of names. A text it could not say anything about stays unread.
const NAMES_PROMPT = 'List the personal names, company and organisation names, street addresses and usernames that appear in the text. Reply with a JSON array of strings, nothing else. Reply [] when there are none. Do not list common words, places, products or technologies.';
async function namesFrom(text, signal, allowed) {
  const model = routerModel(); if (!model) return 'none';
  if (!text.trim()) return [];
  let t;
  try { t = (await ask('local', { model, system: NAMES_PROMPT, text: text.slice(0, PART) + (/qwen/i.test(model) ? ' /no_think' : ''), limit: 400, temperature: 0, signal })).text; }
  catch (e) { if (e.status) return 'error'; throw e; }
  const list = listIn(t); if (!list) return 'useless';
  const where = String(allowed || text).toLowerCase();
  return list.filter(x => x.trim().length > 1 && x.length < 60 && where.includes(x.toLowerCase()));
}
// The list of names in an answer: the last [...] in it that is a JSON array of strings, after any thinking.
function listIn(answer) {
  const said = String(answer || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, ' ');
  for (const m of (said.match(/\[[\s\S]*?\]/g) || []).reverse()) {
    try { const a = JSON.parse(m); if (Array.isArray(a) && a.every(x => typeof x === 'string')) return a; } catch { /* not this one */ }
  }
  return null;
}
export function openMaskMenu() {
  subMenu([
    { label: 'Privacy mask', sub: 'Hide names, companies, e-mails, phone, company and account numbers from cloud models, also inside PDFs', icon: I.shield, checked: !!S.mask.on, run: () => { S.mask.on = !S.mask.on; saveSettings(); renderModes(); openMaskMenu(); } },
    { label: 'Let your local model spot names', sub: ready('local') ? 'It reads each message first and adds the names it finds' : 'Needs a local model', icon: I.leaf, checked: !!S.mask.detect && ready('local'), run: () => { S.mask.detect = !S.mask.detect; saveSettings(); openMaskMenu(); } },
    { label: 'Words to always hide', sub: S.mask.words.length ? S.mask.words.slice(0, 5).join(', ') + (S.mask.words.length > 5 ? '…' : '') : 'Names, companies, project code names…', icon: I.pen, run: () => openEditor({ title: 'Words to always hide', saveLabel: 'Save', values: { words: S.mask.words.join('\n') },
      fields: [{ id: 'words', label: 'One per line', type: 'textarea', placeholder: 'Iven\nNumonix\nProject Falcon', help: 'These are replaced by ⟦NAME-n⟧ in everything sent to a cloud model, and put back in the answers you see.' }],
      onSave: v => { S.mask.words = v.words.split('\n').map(x => x.trim()).filter(Boolean); saveSettings(); renderModes(); } }) },
  ], { note: 'The real values stay in this browser; cloud models only see placeholders and are told to keep them as they are. PDFs are read on your device and sent as masked text; images are not sent while the mask is on. The connection itself is already encrypted (HTTPS). Local models see the real text.' });
}
// The line of the + menu that opens the menu above.
export const maskEntry = () => ({ label: 'Privacy mask', sub: 'Cloud models see ⟦NAME-1⟧ instead of real names', icon: I.shield, right: S.mask.on ? 'On' : ' ', run: openMaskMenu });
// Privacy mask as a pill.
export const maskPill = () => S.mask.on && { text: 'Privacy mask', title: 'Names, e-mails, numbers and your own words are replaced before anything goes to a cloud model', remove() { S.mask.on = false; saveSettings(); renderModes(); } };
export function maskCount(chat) { return chat && chat.maskMap ? Object.keys(chat.maskMap).length : 0; }
// Its part of Settings (Modes › Privacy mask). What it shows comes later; until then its section is left out.
export const maskSettings = { box: 'setMask' };
