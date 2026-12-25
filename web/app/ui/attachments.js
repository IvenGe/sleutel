// Files added to a message: read on this device, made smaller when needed, office files turned into text.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { binaryLine, INLINE_MAX, MAX_FILE as STORE_MAX, newFid, plainSize, sizeTxt } from '../core/stored-rules.js';
import { holdFile } from '../core/stored.js';
import { toast } from './toast.js';
import { renderChips, syncSend } from './composer.js';

const IMG = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const readAs = (file, how) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r[how](file); });
// Any file can be added. Images are shrunk to what the AI services accept, PDFs are sent as documents,
// Office and OpenDocument files and zip archives are unpacked to text, everything else is read as text when it is text,
// and otherwise described by name, type and size (the services cannot read arbitrary binary files).
const MB = 1024 * 1024, MAX_FILE = 200 * MB, MAX_TEXT = 20 * MB, MAX_PDF = 24 * MB, IMG_BYTES = 3.7 * MB, RUN_BYTES = 20e6, KEPT_MAX = 100e6;
// The bytes of the files the AI services cannot read, kept by this page alone for the sandbox and Python
// (features/python.js runFiles), by the key their block carries (fileRef): never in the chat that is saved, so neither in
// the storage of this browser, nor in its vault, nor on the server. One such file can be most of what a browser keeps
// for a site. A page loaded again, or another device, does not have them. The oldest go first above KEPT_MAX in all.
const KEPT = new Map();
export const keptBytes = ref => (typeof ref === 'string' && KEPT.get(ref)) || null;
// Sleutel locks (ui/lock.js lockNow): the bytes go with what else the page held, so that a locked page keeps none of them.
// A file attached and not sent yet keeps its name, type and size; what then needs its bytes names it as no longer here.
export const forgetKept = () => KEPT.clear();
function keepBytes(bytes) {
  const ref = 'f' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  KEPT.set(ref, bytes);
  let total = 0; for (const b of KEPT.values()) total += b.length;
  for (const [k, b] of KEPT) { if (total <= KEPT_MAX || k === ref) break; KEPT.delete(k); total -= b.length; }
  return ref;
}
export const extOf = n => ((n || '').match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
// A block over INLINE_MAX may go to the Sleutel server once its chat has its id (core/stored.js keepOnServer): it gets
// an id of its own, by which the block is found again in the chat when the server has its file.
const withUpId = (block, bytes) => bytes > INLINE_MAX ? Object.assign(block, { upId: 'u' + newFid() }) : block;
const TEXTY = /^(txt|md|markdown|json|jsonl|csv|tsv|js|mjs|cjs|ts|tsx|jsx|py|html?|css|scss|less|xml|svg|ya?ml|toml|ini|cfg|conf|env|sql|sh|bash|zsh|ps1|bat|cmd|log|tex|bib|java|kt|kts|scala|c|h|cpp|hpp|cc|cs|go|rs|php|rb|pl|lua|r|m|swift|dart|vue|svelte|gradle|properties|dockerfile|makefile|mk|cmake|srt|vtt|rtf|eml|ics|vcf|gitignore|lock|patch|diff)$/;
const xmlDecode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const xmlText = s => xmlDecode(s.replace(/<(w|a):tab\/>|<text:tab\/>/g, '\t').replace(/<w:br\/>|<a:br\/>|<text:line-break\/>/g, '\n')
  .replace(/<\/w:p>|<\/a:p>|<\/text:p>|<\/text:h>|<text:p[^>]*\/>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
export async function officeText(f, ext) {
  if (!window.JSZip) throw new Error('load');           // the zip tool did not load (refused by its hash, or not reached)
  const zip = await JSZip.loadAsync(f), get = n => zip.file(n) ? zip.file(n).async('string') : Promise.resolve('');
  const num = n => +(n.match(/(\d+)\.xml$/) || [0, 0])[1];
  if (ext === 'docx' || ext === 'docm' || ext === 'dotx') return xmlText(await get('word/document.xml'));
  if (ext === 'pptx' || ext === 'pptm') {
    const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
    return (await Promise.all(slides.map(async (n, i) => `## Slide ${i + 1}\n${xmlText(await get(n))}`))).join('\n\n');
  }
  if (ext === 'xlsx' || ext === 'xlsm') {
    const shared = [...(await get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlDecode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
    const rels = {}; [...(await get('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].forEach(m => { rels[m[1]] = m[2].replace(/^\/?(xl\/)?/, 'xl/'); });
    const sheets = [...(await get('xl/workbook.xml')).matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].map(m => ({ name: xmlDecode(m[1]), file: rels[m[2]] }));
    const col = c => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const out = [];
    for (const sh of sheets) {
      const xml = await get(sh.file || ''), rows = [];
      for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells = [];
        for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const t = (c[2].match(/t="(\w+)"/) || [])[1], v = ((c[3] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1], is = ((c[3] || '').match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1];
          cells[col(c[1])] = t === 's' ? shared[+v] || '' : t === 'inlineStr' ? xmlDecode(is || '') : xmlDecode(v || '');
        }
        if (cells.length) rows.push(Array.from(cells, x => x || '').join('\t'));
      }
      out.push(`## Sheet: ${sh.name}\n${rows.join('\n')}`);
    }
    return out.join('\n\n');
  }
  if (/^od[tsp]$/.test(ext)) return xmlText(await get('content.xml'));
  // other zip archives: list everything and include the text files inside
  const entries = Object.values(zip.files).filter(e => !e.dir);
  let text = `Archive with ${entries.length} file${entries.length === 1 ? '' : 's'}:\n${entries.slice(0, 500).map(e => e.name).join('\n')}${entries.length > 500 ? '\n…' : ''}`, budget = 2 * MB;
  for (const e of entries) {
    if (budget <= 0 || !TEXTY.test(extOf(e.name))) continue;
    const t = await e.async('string'); if (/\u0000/.test(t.slice(0, 4000))) continue;
    const part = t.slice(0, budget); budget -= part.length;
    text += `\n\n<file name="${e.name}">\n${part}${part.length < t.length ? '\n[…cut]' : ''}\n</file>`;
  }
  return text;
}
async function fitImage(f) {
  const url = await readAs(f, 'readAsDataURL');
  if (IMG.includes(f.type) && f.size <= IMG_BYTES) return { url, type: f.type };
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('cannot decode')); i.src = url; });
  let side = 2400, q = 0.9, out = '';
  for (let k = 0; k < 8; k++) {
    const sc = Math.min(1, side / Math.max(img.naturalWidth || side, img.naturalHeight || side)), cv = el('canvas');
    cv.width = Math.max(1, Math.round((img.naturalWidth || side) * sc)); cv.height = Math.max(1, Math.round((img.naturalHeight || side) * sc));
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    out = cv.toDataURL('image/jpeg', q);
    if (out.length * 0.75 <= IMG_BYTES) break;
    side = Math.round(side * 0.8); q = Math.max(0.6, q - 0.07);
  }
  return { url: out, type: 'image/jpeg' };
}
// A small picture of an attached one, a JPEG data URL of at most 16 KB (or '' when it cannot be drawn): the reference
// that stands in the chat once the picture is kept on the Sleutel server carries it (core/stored.js; main.js hands this
// in), so that the thread can show something at once, without fetching the picture.
export async function pictureThumb(b) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('cannot decode')); i.src = `data:${b.source.media_type};base64,${b.source.data}`; });
  for (const [side, q] of [[160, 0.7], [128, 0.6], [96, 0.5], [64, 0.4]]) {
    const w = img.naturalWidth || side, h = img.naturalHeight || side, sc = Math.min(1, side / Math.max(w, h)), cv = el('canvas');
    cv.width = Math.max(1, Math.round(w * sc)); cv.height = Math.max(1, Math.round(h * sc));
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL('image/jpeg', q);
    if (out.length <= 16384) return out;
  }
  return '';
}
// The line of the + menu that opens the file picker of the page. What is picked there comes in through addFiles.
export const filesEntry = () => ({ label: 'Add files or photos', icon: I.clip, kbd: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘U' : 'Ctrl+U', run: () => $('file').click() });
export async function addFiles(fileList) {
  for (const f of fileList) {
    const ext = extOf(f.name), name = f.name || 'file';
    try {
      if (f.size > MAX_FILE) { toast(`${name} is larger than ${MAX_FILE / MB} MB.`); continue; }
      if (f.type.startsWith('image/') && !/heic|heif/i.test(f.type + ext)) {
        try {
          const { url, type } = await fitImage(f);
          const data = url.split(',')[1];
          app.pendingFiles.push({ name, preview: url, block: withUpId({ type: 'image', fileName: name, source: { type: 'base64', media_type: type, data } }, data.length * 0.75) });
          if (type !== f.type || f.size > IMG_BYTES) toast(`${name} was made smaller so the AI services accept it.`);
          continue;
        } catch { /* not decodable here: handled as a file below */ }
      }
      if (f.type === 'application/pdf' || ext === 'pdf') {
        if (f.size > MAX_PDF) { toast(`${name} is ${sizeTxt(f.size)}. The AI services take PDFs up to about 24 MB; split it or save it smaller.`); continue; }
        const url = await readAs(f, 'readAsDataURL');
        app.pendingFiles.push({ name, block: withUpId({ type: 'document', fileName: name, source: { type: 'base64', media_type: 'application/pdf', data: url.split(',')[1] } }, f.size) });
        continue;
      }
      let txt = null, how = '';
      if (/^(docx|docm|dotx|pptx|pptm|xlsx|xlsm|odt|ods|odp|zip|jar|epub)$/.test(ext)) {
        let missing = false;
        try { txt = await officeText(f, ext === 'epub' || ext === 'jar' ? 'zip' : ext); how = ' (text taken from the file)'; } catch (e) { txt = null; missing = !!e && e.message === 'load'; }
        // Not sent as a file the services cannot read: its text is what was wanted, and a try later can read it.
        if (missing) { toast(`The zip tool did not load, so the text of ${name} could not be read. Check the connection and try again.`); continue; }
      }
      if (txt == null && f.size <= MAX_TEXT) {
        const t = await readAs(f, 'readAsText');
        if (!/\u0000/.test(t.slice(0, 8000))) txt = t;
      }
      if (txt != null) {
        const block = { type: 'text', fileName: name, text: `<file name="${name}"${how ? ' note="text extracted from the original file"' : ''}>\n${txt}\n</file>` };
        app.pendingFiles.push({ name, block: withUpId(block, plainSize(block)) });
        if (txt.length > 600000) toast(`${name} is very long. It may not fit in what the model can read at once.`);
        continue;
      }
      // Binary file the services can't read (audio, video, programs, HEIC photos, …): send what is known about it. Its
      // bytes stay with this page (keptBytes above) for the sandbox and Python, up to what a command takes along at once.
      // A large one may go to the Sleutel server as it is: the file is handed over for that, to be read when it goes.
      const ref = f.size && f.size <= RUN_BYTES ? keepBytes(new Uint8Array(await readAs(f, 'readAsArrayBuffer'))) : '';
      const block = withUpId({ type: 'text', fileName: name, text: binaryLine(name, f.type || ext || 'unknown', f.size), ...(ref ? { fileRef: ref } : {}) }, f.size <= STORE_MAX ? f.size : 0);
      if (block.upId) holdFile(block.upId, f);
      app.pendingFiles.push({ name, block });
      toast(`${name} can't be read by the AI services. Only its name, type and size are sent.`);
    } catch { toast(`${name} could not be read.`); }
  }
  renderChips(); syncSend();
}
