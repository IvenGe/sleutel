// The privacy mask: private values are replaced before a message leaves this device, and put back in the reply.
import { I } from '../core/icons.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { unb64 } from '../core/vault.js';
import { splitThink } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { headers } from '../chat/api.js';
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
export async function scanAttachments(chat, signal, progress) {
  if (!S.mask.detect || !ready('local')) return '';
  const last = chat.messages.filter(m => m.role === 'user').pop(); if (!last) return '';
  let note = '';
  for (const b of last.content) {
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
    } catch (e) { if (signal.aborted) throw e; note = 'your local model was too slow, so only the built-in patterns were used'; }
  }
  return note;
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
export async function detectNames(chat, text, signal, allowed) {                            // ask the local model which names and organisations appear
  const model = routerModel(); if (!model || !text.trim()) return [];
  const res = await fetch(baseOf('local') + '/chat/completions', { method: 'POST', headers: headers('local', keyOf('local')), signal,
    body: JSON.stringify({ model, stream: false, temperature: 0, max_tokens: 400, messages: [{ role: 'system', content: 'List the personal names, company and organisation names, street addresses and usernames that appear in the text. Reply with a JSON array of strings, nothing else. Reply [] when there are none. Do not list common words, places, products or technologies.' }, { role: 'user', content: text.slice(0, 6000) + (/qwen/i.test(model) ? ' /no_think' : '') }] }) });
  if (!res.ok) return [];
  const j = await res.json(), t = splitThink((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').text, m = t.match(/\[[\s\S]*?\]/);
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
