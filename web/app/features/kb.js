// Project files: the knowledge base of a project, searched for what fits the question.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { kbBase } from '../core/storage.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { on } from '../core/events.js';
import { unseal } from '../core/seal.js';
import { plainText, projectById } from '../core/chats.js';
import { saveProjects } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { openMenu } from '../ui/menu.js';
import { renderAll } from '../ui/navigation.js';
import { extOf, officeText, readAs } from '../ui/attachments.js';
import { maskOn, pdfText, readForNames } from './mask.js';
import { htmlToText } from './links.js';
import { openPlusMenu } from '../ui/plusmenu.js';

// The text of each file is kept in this browser (IndexedDB) and on the server; the project only lists the files. Both
// follow encryption: while it is on, the text is kept sealed with the passphrase key, here as well, and while Sleutel is
// locked a file can only be held in memory. For every question the best matching passages are found here and sent along.
const KBDB = (() => {
  const mem = new Map(); let dbp = null;
  // The database of this account. It is let go of at once when it is to be deleted (core/account.js).
  const db = () => dbp || (dbp = new Promise((res, rej) => { try { const r = indexedDB.open(kbBase(), 1); r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); }; r.onerror = () => rej(r.error); } catch (e) { rej(e); } }));
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('docs', mode), r = fn(t.objectStore('docs')); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }); };
  const put = async (id, v) => { try { const kept = await SYNC.wrap(v); await tx('readwrite', s => s.put(kept, id)); mem.delete(id); } catch { mem.set(id, v); } };
  // Whether the database is there, asked without making it (opening it would); taken to be there when the browser cannot say.
  const there = async () => { if (dbp) return true; try { return (await indexedDB.databases()).some(x => x.name === kbBase()); } catch { return true; } };
  return {
    mem: id => mem.get(id),                                                                     // held in memory only
    kept: async id => { try { return await tx('readonly', s => s.get(id)); } catch { return undefined; } },   // sealed or not
    put,                                                                                         // sealed while encryption is on
    flush: async () => { for (const [id, v] of [...mem]) await put(id, v); },
    del: async id => { mem.delete(id); try { await tx('readwrite', s => s.delete(id)); } catch {} },
    ids: async () => { try { return await there() ? await tx('readonly', s => s.getAllKeys()) : []; } catch { return null; } },
  };
})();
// The work on the copy of one file (reading it, sealing it, opening it again) is done one at a time, and each looks at
// the file as it is when its turn comes.
const turns = new Map();
function inTurn(id, fn) {
  const done = (turns.get(id) || Promise.resolve()).then(fn), last = done.catch(() => {});
  turns.set(id, last); last.then(() => { if (turns.get(id) === last) turns.delete(id); });
  return done;
}
// A file as it is kept or sent, readable with key: as it is when it is not sealed, null when key does not open it.
const openWith = async (x, key) => !x || !x.enc ? x : key ? unseal(x.enc, key).catch(() => null) : null;
// What this browser holds of a file, readable with key (the key in hand); undefined when it holds nothing it can read.
const held = async (id, key = app.vaultKey) => KBDB.mem(id) || await openWith(await KBDB.kept(id), key) || undefined;
// Whether this browser keeps a file readable as it is: while encryption is on, that is one left so from before.
const loose = async id => { const k = !KBDB.mem(id) && await KBDB.kept(id); return !!k && !k.enc; };
const listedIds = () => new Set((app.projects || []).flatMap(p => (p.kb || []).map(d => d.id)));
// The ids of the files whose text this browser keeps, for Settings › Storage; null when they cannot be read.
export const kbHeld = () => KBDB.ids();
async function kbUpload(doc) {
  if (!SYNC.on() || SYNC.paused()) return false;
  try { await SYNC.api('PUT', '/kb/' + doc.id, { data: await SYNC.wrap({ ...doc, unsynced: undefined }) }); return true; } catch { return false; }
}
// A file whose copy on the server is not as this browser keeps it (unsynced) is sent up, as the lock is now.
async function goUp(d) { if (await kbUpload(d)) { delete d.unsynced; await KBDB.put(d.id, d); } }
// A file kept here anew and sent up, as the lock is now. It is marked unsynced first: what cannot go up now goes later.
async function keepUp(d) { if (SYNC.on()) d.unsynced = true; await KBDB.put(d.id, d); if (d.unsynced) await goUp(d); }
// A file kept here as the lock is now, after it was kept in the other form (sealed or readable). The copy on the server
// goes up again where it is in the other form too, or cannot be looked at now; a file gone from the server stays gone.
async function keepAsLock(d) {
  const known = SYNC.on() && !d.unsynced;      // the copy on the server was as this browser kept it
  if (known) d.unsynced = true;
  await KBDB.put(d.id, d);
  if (known) {
    let other = true;
    try { const r = await SYNC.api('GET', '/kb/' + d.id); other = !!(r && r.data) && !!r.data.enc !== !!S.lock; }
    catch (e) { if (e.message === 'HTTP 404') other = false; }
    if (!other) { delete d.unsynced; await KBDB.put(d.id, d); return; }
  }
  if (d.unsynced) await goUp(d);
}
const kbGet = id => inTurn(id, async () => {
  let d = await held(id);
  if (d) {
    if (S.lock && app.vaultKey && await loose(id)) await keepAsLock(d);    // left readable from before: sealed now
    else if (d.unsynced) await goUp(d);
    return d;
  }
  if (!SYNC.on() || SYNC.paused()) return null;
  let sent; try { sent = (await SYNC.api('GET', '/kb/' + id)).data; d = await SYNC.open(sent); } catch { return null; }
  if (!d || d.text == null) return null;
  if (S.lock && !sent.enc) await keepUp(d);                                 // readable on the server from before: sealed there too
  else await KBDB.put(id, d);
  return d;
});
// The lock changes here (ui/lock.js; main.js hands it these two). Right before, kbFiles reads the text of every file this
// browser keeps or the projects list, with the key in hand then: it takes that key and the list at once. Once the lock
// changed, kbKeep keeps them again as it is now, here and on the server, so that every device reads them with the lock
// it gets: sealed with the new key, or readable once encryption is off.
export function kbFiles() {
  const key = app.vaultKey, listed = listedIds();
  return (async () => {
    const out = [];
    for (const id of new Set([...(await KBDB.ids() || []), ...listed])) {
      let d = await held(id, key);
      if (!d && listed.has(id) && SYNC.on()) { try { d = await openWith((await SYNC.api('GET', '/kb/' + id)).data, key); } catch {} }
      if (d && d.text != null) out.push(d);
    }
    return out;
  })();
}
export async function kbKeep(files) {
  const docs = await files, listed = listedIds(), up = [];
  for (const d of docs) await inTurn(d.id, () => { if (SYNC.on() && listed.has(d.id)) { d.unsynced = true; up.push(d); } return KBDB.put(d.id, d); });
  for (const d of up) await inTurn(d.id, () => goUp(d));
}
// Sleutel was unlocked (core/sync.js tells it): what was held in memory while it was locked is kept, and what this browser
// kept readable from before while encryption is on is sealed, here and on the server.
async function kbSealKept() {
  await KBDB.flush();
  for (const id of await KBDB.ids() || []) {
    if (!S.lock || !app.vaultKey) return;
    await inTurn(id, async () => { const d = S.lock && app.vaultKey && await loose(id) && await held(id); if (d) await keepAsLock(d); });
  }
}
// Encryption was turned off on another device (core/sync.js tells it, with the key this browser had): what this browser
// kept sealed with that key is kept readable again, and so is the copy on the server where that is still sealed, as the
// copy of a file added here with the lock this browser still had.
async function kbOpenAgain(key) {
  for (const id of await KBDB.ids() || []) {
    await inTurn(id, async () => { const k = await KBDB.kept(id), d = k && k.enc ? await openWith(k, key) : null; if (d) await keepAsLock(d); });
  }
}
on('unlocked', kbSealKept);
on('encryption-off-elsewhere', kbOpenAgain);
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
  if (maskOn(chat, prov)) {           // names in the passages are masked too: the local model reads each passage whole, once
    const names = st.reason, note = await readForNames(chat, signal, { texts: picked.map(p => `${p.name}\n${p.text}`), say: t => { st.reason = t; queue(); }, reading: 'your local model looks for names in the passages' });
    st.reason = [names, note].filter(Boolean).join(', ');
  }
  st.done = true; queue();
  return `# Project files\nPassages from the files of the project "${pr.name}" that match the question. Use them when they help and say which file you used. If they don't contain the answer, say so instead of guessing.\n\n${body}`;
}
