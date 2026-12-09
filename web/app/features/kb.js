// Project files: the knowledge base of a project, searched for what fits the question.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { ACCT } from '../core/storage.js';
import { ready, S } from '../core/settings.js';
import { plainText, projectById } from '../core/chats.js';
import { saveProjects } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { renderAll } from '../ui/navigation.js';
import { extOf, officeText, readAs } from '../ui/attachments.js';
import { detectNames, limitSignal, maskOn, pdfText } from './mask.js';
import { htmlToText } from './links.js';
import { openPlusMenu } from '../ui/plusmenu.js';

// The text of each file is kept in this browser (IndexedDB) and on the server (sealed when encryption is on);
// the project only lists the files. For every question the best matching passages are found here and sent along.
const KBDB = (() => {
  const mem = new Map(); let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => { try { const r = indexedDB.open('sleutel-kb-' + (ACCT || 'local'), 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); } catch (e) { rej(e); } }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('docs', mode), r = fn(t.objectStore('docs')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  return {
    get: async id => { if (mem.has(id)) return mem.get(id); try { return await tx('readonly', s => s.get(id)); } catch { return undefined; } },
    put: async (id, v) => { try { await tx('readwrite', s => s.put(v, id)); mem.delete(id); } catch { mem.set(id, v); } },
    del: async id => { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch {} },
    ids: async () => { try { return await tx('readonly', s => s.getAllKeys()); } catch { return null; } },
  };
})();
// The ids of the files whose text this browser keeps, for Settings › Storage; null when they cannot be read.
export const kbHeld = () => KBDB.ids();
async function kbUpload(doc) {
  if (!SYNC.on() || SYNC.paused()) return false;
  try { await SYNC.api('PUT', '/kb/' + doc.id, { data: await SYNC.wrap(doc) }); return true; } catch { return false; }
}
async function kbGet(id) {
  let d = await KBDB.get(id);
  if (d && d.unsynced && await kbUpload(d)) { delete d.unsynced; await KBDB.put(id, d); }
  if (d) return d;
  if (!SYNC.on() || SYNC.paused()) return null;
  try { const r = await SYNC.api('GET', '/kb/' + id); d = await SYNC.open(r.data); } catch { return null; }
  if (d && d.text != null) { await KBDB.put(id, d); return d; }
  return null;
}
export function kbForget(id) { KBDB.del(id); kbIndex.delete(id); if (SYNC.on()) SYNC.api('DELETE', '/kb/' + id, {}).catch(() => {}); }
async function fileText(f) {
  const ext = extOf(f.name || '');
  if (ext === 'pdf' || f.type === 'application/pdf') { const url = await readAs(f, 'readAsDataURL'); return pdfText({ type: 'document', fileName: f.name, source: { type: 'base64', media_type: 'application/pdf', data: url.split(',')[1] } }); }
  if (/^(docx|docm|dotx|pptx|pptm|xlsx|xlsm|odt|ods|odp|epub)$/.test(ext)) return officeText(f, ext === 'epub' ? 'zip' : ext);
  if (/^(html?|xhtml)$/.test(ext)) return htmlToText(await readAs(f, 'readAsText')).text;
  const t = await readAs(f, 'readAsText'); return /\u0000/.test(t.slice(0, 8000)) ? '' : t;
}
export async function kbAdd(pr, files) {
  if (!pr.kb) pr.kb = [];
  let added = 0;
  for (const f of files) {
    toast(`Reading ${f.name}…`);
    let text = ''; try { text = await fileText(f); } catch {}
    if (!text || !text.trim()) { toast(`${f.name}: no text found in it (a scan without text cannot be searched).`); continue; }
    const doc = { id: uid(), projectId: pr.id, name: f.name, size: text.length, at: Date.now(), text: text.slice(0, 3e6) };
    if (!(await kbUpload(doc)) && SYNC.on()) doc.unsynced = true;
    await KBDB.put(doc.id, doc); pr.kb.push({ id: doc.id, name: doc.name, size: doc.text.length, at: doc.at }); added++;
  }
  saveProjects(); renderAll();
  if (added) toast(`${added} file${added > 1 ? 's' : ''} added to ${pr.name}`);
}
function kbPick(pr) {
  const inp = el('input'); inp.type = 'file'; inp.multiple = true; inp.hidden = true; document.body.appendChild(inp);
  inp.addEventListener('change', () => { const l = [...inp.files]; inp.remove(); if (l.length) kbAdd(pr, l); });
  inp.click();
}
export function openKnowledge(pr, anchor) {
  const list = pr.kb || [];
  openMenu(anchor || $('attach'), [
    ...(anchor ? [] : [{ label: 'Back', icon: I.back, run: openPlusMenu }]),
    { heading: list.length ? `Files in ${pr.name}` : `No files in ${pr.name} yet` },
    ...list.map(d => ({ label: d.name, sub: `${d.size >= 1e6 ? (d.size / 1e6).toFixed(1) + 'M' : Math.max(1, Math.round(d.size / 1000)) + 'k'} characters · tap to remove`, icon: I.doc,
      run: async () => { if (await confirmDialog('Remove this file?', `“${d.name}” is no longer searched in ${pr.name}.`, 'Remove')) { pr.kb = pr.kb.filter(x => x.id !== d.id); kbForget(d.id); saveProjects(); renderAll(); toast('File removed'); } } })),
    { label: 'Add files', sub: 'PDF, Word, Excel, PowerPoint, text, web pages', icon: I.plus, run: () => kbPick(pr) },
  ], { note: 'For every question in this project, Sleutel searches these files and sends the matching passages along, so even very large documents can be used.' });
}
// The line of the + menu that opens the files of the project the open chat is in. Without a project there is no such line.
export const projectFilesEntry = ({ project }) => project && { label: 'Project files', sub: `Files Sleutel searches in ${project.name}`, icon: I.doc, right: project.kb && project.kb.length ? String(project.kb.length) : '', menu: true, run: () => openKnowledge(project) };
// The / command that opens the same files.
export const filesCommand = { name: 'files', note: 'files of this project', run: ({ project }) => { if (project) openKnowledge(project); else toast('Open a chat in a project first'); } };
const KB_STOP = new Set('de het een en van in op te dat die is zijn voor met als aan er niet om ook maar bij of uit dan nog wel naar door over tot je ik we wij u hij zij ze wat hoe wie waar welke kan moet heeft hebben was worden wordt the a an and of to in is are for on with as at by be or this that it from not what how who which can le la les et des du un une est pour dans que qui sur pas der die das und ist nicht'.split(' '));
const kbTokens = t => (t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]{2,}/gu) || []).filter(w => !KB_STOP.has(w)).map(w => w.length > 5 ? w.replace(/(en|es|s|e)$/, '') : w);
function kbChunks(text) {
  const out = [], paras = text.replace(/\r/g, '').split(/\n\s*\n/); let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let p of paras) {
    while (p.length > 1600) { const cut = p.lastIndexOf('. ', 1400); const at = cut > 600 ? cut + 1 : 1400; if (cur) push(); out.push(p.slice(0, at).trim()); p = p.slice(at); }
    if (cur.length + p.length > 1400) push();
    cur += (cur ? '\n\n' : '') + p;
  }
  push(); return out;
}
const kbIndex = new Map();   // file id -> its passages with word counts
function kbIndexed(doc) {
  if (kbIndex.has(doc.id)) return kbIndex.get(doc.id);
  const parts = kbChunks(doc.text).map((text, k) => { const tf = new Map(); const toks = kbTokens(text); toks.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); return { text, part: k + 1, tf, len: toks.length || 1, name: doc.name }; });
  kbIndex.set(doc.id, parts); return parts;
}
function kbSearch(docs, q, budget = 10000, max = 8) {
  const parts = docs.flatMap(kbIndexed), qt = [...new Set(kbTokens(q))];
  if (!parts.length || !qt.length) return [];
  const N = parts.length, avg = parts.reduce((n, p) => n + p.len, 0) / N, df = new Map(qt.map(w => [w, parts.filter(p => p.tf.has(w)).length]));
  const scored = parts.map(p => ({ p, score: qt.reduce((s, w) => { const f = p.tf.get(w) || 0; if (!f) return s; const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5)); return s + idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * p.len / avg)); }, 0) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const pick = []; let used = 0;
  for (const x of scored) { if (pick.length >= max || used + x.p.text.length > budget) continue; pick.push(x.p); used += x.p.text.length; }
  return pick;
}
export async function knowledgeNote(chat, history, step, queue, prov, signal) {
  const pr = projectById(chat.projectId); if (!pr || !pr.kb || !pr.kb.length) return '';
  const st = step({ t: 'route', label: 'Searching the project files', reason: '' });
  const docs = []; for (const d of pr.kb) { const x = await kbGet(d.id); if (x) docs.push(x); }
  let picked = [];
  if (!docs.length) { st.label = 'The project files could not be read'; st.reason = 'not in this browser and the server cannot be reached'; }
  else {
    const total = docs.reduce((n, d) => n + d.text.length, 0);
    if (total <= 14000) picked = docs.map(d => ({ name: d.name, text: d.text, part: 0 }));
    else { const users = history.filter(m => m.role === 'user'), q = users.slice(-2).map(plainText).join('\n'); picked = kbSearch(docs, q); }
    st.label = picked.length ? `Used ${picked.length} passage${picked.length > 1 ? 's' : ''} from the project files` : 'Nothing in the project files matched';
    st.reason = [...new Set(picked.map(p => p.name))].join(', ').slice(0, 180);
  }
  queue();
  if (!picked.length) { st.done = true; return ''; }
  const body = picked.map(p => `<file name="${p.name}"${p.part ? ` part="${p.part}"` : ''}>\n${p.text}\n</file>`).join('\n\n');
  if (maskOn(chat, prov) && S.mask.detect && ready('local')) {           // names in the passages are masked too
    st.reason = 'your local model looks for names in the passages'; queue();
    try { const found = await detectNames(chat, body.slice(0, 20000), limitSignal(signal, 45000)); if (found.length) chat.maskWords = [...new Set([...(chat.maskWords || []), ...found])]; } catch (e) { if (e.name === 'AbortError' && signal.aborted) throw e; }
    st.reason = [...new Set(picked.map(p => p.name))].join(', ').slice(0, 180);
  }
  st.done = true; queue();
  return `# Project files\nPassages from the files of the project "${pr.name}" that match the question. Use them when they help and say which file you used. If they don't contain the answer, say so instead of guessing.\n\n${body}`;
}
