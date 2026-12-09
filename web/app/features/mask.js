// The privacy mask: private values are replaced before a message leaves this device, and put back in the reply.
import { I } from '../core/icons.js';
import { PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { plainText } from '../core/chats.js';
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
export const limitSignal = (signal, ms) => AbortSignal.any && AbortSignal.timeout ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : signal;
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
// Finding names in a long attachment: collect the capitalised words and phrases on this device, then ask the local model
// once which of them are names of people or organisations. Much faster than letting it read every page.
const CAND_RE = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}&'.-]*(?:[ \t]+(?:(?:van|de|der|den|von|du|la|le|di|da|ten|ter|op)[ \t]+)*\p{Lu}[\p{L}\p{N}&'.-]*){0,3}/gu;
// Every file of the user is checked once (b.scanned), also one attached in an earlier turn that stayed on this computer:
// the files of the latest message first, then the earlier ones. When the local model fails on a file, the files left
// are checked the next time and the built-in patterns do the work now.
export async function scanAttachments(chat, signal, progress) {
  if (!S.mask.detect || !ready('local')) return '';
  for (const msg of chat.messages.filter(m => m.role === 'user').reverse()) {
    for (const b of msg.content || []) {
      const t = b.type === 'document' ? b.localText : b.type === 'text' && b.fileName ? b.text : '';
      if (!t || b.scanned) continue;
      const seen = new Set();
      for (const m of t.matchAll(CAND_RE)) { const w = m[0].replace(/[.'-]+$/, ''); if (w.length > 2 && w.length < 60) seen.add(w); }
      const cands = [...seen].slice(0, 400);
      if (!cands.length) { b.scanned = true; continue; }
      progress && progress(`your local model checks ${cands.length} possible names in ${b.fileName || 'the file'}`);
      try {
        const found = await detectNames(chat, `Candidate words and phrases found in a document, one per line:\n${cands.join('\n')}`, limitSignal(signal, 60000), t);   // a name counts when it really occurs in the file
        if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])];
        b.scanned = true;
      } catch (e) { if (signal.aborted) throw e; return SLOW; }
    }
  }
  return '';
}
const SLOW = 'your local model was too slow, so only the built-in patterns were used';
/* ---- names in the conversation ---- */
// Under the mask the local model reads the conversation for names before any of it leaves this computer: every message
// of the user and every reply written on this computer, not only the latest message, so that a name from a turn that
// stayed here is hidden as well once the chat moves to a service. A reply of a service under the mask holds only names
// it got as placeholders. A message keeps a mark of the text that was read (namesRead, a short hash), so it is read
// again only when that text changes, also after the page is loaded again.
const textMark = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) | 0; return t.length.toString(36) + '.' + (h >>> 0).toString(36); };
const writtenHere = m => m.role === 'assistant' && !!(PROVIDERS[m.provider] || {}).onDevice;
export const unreadForNames = msgs => msgs.filter(m => m && !m.pending && (m.role === 'user' || writtenHere(m)) && (m.content || []).length && plainText(m).trim() && m.namesRead !== textMark(plainText(m)));
// What the local model reads for names, in parts as long as it reads at once (namesFrom: 6000 characters): short
// messages together, a long one in pieces. done: the messages that are read in full once that part is.
function namesParts(msgs, size = 6000) {
  const parts = []; let part = { text: '', done: [] };
  for (const m of msgs) {
    const text = plainText(m);
    for (let i = 0; i < text.length; i += size) {
      const piece = text.slice(i, i + size);
      if (part.text && part.text.length + 2 + piece.length > size) { parts.push(part); part = { text: '', done: [] }; }
      part.text += (part.text ? '\n\n' : '') + piece;
    }
    part.done.push(m);
  }
  if (part.done.length) parts.push(part);
  return parts;
}
// Reads the messages of msgs not read yet, within one limit for all of them. Gives a note when the local model was too
// slow (what it did not get to is read the next time), else ''. When the local model cannot be asked or says no, the
// messages stay unread and the built-in patterns do the work.
export async function lookForNames(chat, msgs, signal, ms = 45000) {
  const unread = unreadForNames(msgs);
  if (!unread.length || !S.mask.detect || !ready('local')) return '';
  try {
    const limit = limitSignal(signal, ms);
    for (const part of namesParts(unread)) {
      const found = await namesFrom(chat, part.text, limit);
      if (!found) break;
      if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])];
      part.done.forEach(m => { m.namesRead = textMark(plainText(m)); });
    }
  } catch (e) { if (e.name === 'AbortError' || signal.aborted) throw e; return SLOW; }
  return '';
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
export const detectNames = async (chat, text, signal, allowed) => (await namesFrom(chat, text, signal, allowed)) || [];
async function namesFrom(chat, text, signal, allowed) {                            // ask the local model which names and organisations appear
  const model = routerModel(); if (!model) return null;
  if (!text.trim()) return [];
  const system = 'List the personal names, company and organisation names, street addresses and usernames that appear in the text. Reply with a JSON array of strings, nothing else. Reply [] when there are none. Do not list common words, places, products or technologies.';
  let t;
  try { t = (await ask('local', { model, system, text: text.slice(0, 6000) + (/qwen/i.test(model) ? ' /no_think' : ''), limit: 400, temperature: 0, signal })).text; }
  catch (e) { if (e.status) return null; throw e; }                    // the local server said no: no names, but no failure either
  const m = t.match(/\[[\s\S]*?\]/);
  try { return (JSON.parse(m ? m[0] : '[]') || []).filter(x => typeof x === 'string' && x.trim().length > 1 && x.length < 60 && (allowed ? allowed.includes(x) : text.includes(x))); } catch { return []; }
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
