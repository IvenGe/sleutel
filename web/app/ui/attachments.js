// Files added to a message: read on this device, made smaller when needed, office files turned into text.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { binaryLine, INLINE_MAX, MAX_FILE as STORE_MAX, newFid, plainSize, sizeTxt } from '../core/stored-rules.js';
import { holdFile, letGo } from '../core/stored.js';
import { PASTED_NAME } from '../core/message.js';
import { imageSize, imageType } from '../files/image-size.js';
import { readOffice } from '../files/office-read.js';
import { toast } from './toast.js';
import { pastedOf, renderChips, syncSend } from './composer.js';
import { filesChanged } from './drafts.js';

const IMG = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const readAs = (file, how) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r[how](file); });
// Any file can be added. Images are shrunk to what the AI services accept, PDFs are sent as documents,
// Office and OpenDocument files and zip archives are unpacked to text, everything else is read as text when it is text,
// and otherwise described by name, type and size (the services cannot read arbitrary binary files).
// MAX_PDF: the largest PDF that goes to the AI services as it is: its base64 is a third larger, and a request holds at most
// 30 MB (sandbox/fit.js FIT.limit). A larger one goes as the text read from it on this device. MAX_TEXT: the largest text
// read whole; of a larger one its start and its end are read (textEnds).
const MB = 1024 * 1024, MAX_FILE = 200 * MB, MAX_TEXT = 20 * MB, MAX_PDF = 21 * MB, IMG_BYTES = 3.7 * MB, RUN_BYTES = 20e6, KEPT_MAX = 100e6;
// The most of one attached text that one request carries (about 100,000 tokens, so that it fits the usual models): a longer
// one goes in part, its start and its end (sandbox/fit.js FIT.text), the same in every request; the chat keeps it whole,
// and with the computer on the whole file is there. A model on this device gets the whole text. A text at most TEXT_OVER
// longer goes whole all the same: the line that would say what was left out costs about as much as the cut saves.
export const TEXT_SEND = 400000, TEXT_OVER = 1000;
// A picture longer than MAX_SIDE on a side is refused by the AI services (Anthropic's limit), and one of more than
// MAX_AREA pixels cannot be drawn on a canvas in every browser (Safari on iOS draws none larger): either is drawn anew.
export const MAX_SIDE = 8000, MAX_AREA = 16777216;
const HEAD = 256 * 1024;            // what is read of a picture to learn its size from its header (files/image-size.js)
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
// Word, PowerPoint, Excel and OpenDocument files are read by files/office-read.js from their XML parts and the lists of
// relationships between them (which part is which sheet, slide or notes), handed over whole; any other zip is listed.
export async function officeText(f, ext) {
  if (!window.JSZip) throw new Error('load');           // the zip tool did not load (refused by its hash, or not reached)
  const zip = await JSZip.loadAsync(f);
  if (/^(docx|docm|dotx|pptx|pptm|xlsx|xlsm|od[tsp])$/.test(ext)) {
    const parts = new Map();
    for (const e of Object.values(zip.files)) if (!e.dir && /\.(xml|rels)$/i.test(e.name)) parts.set(e.name, await e.async('string'));
    return readOffice(ext, parts);
  }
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
// A picture the AI services take as it is (one of IMG by its bytes, small enough in bytes, and in pixels by its header
// or else by decoding it) goes as it is. Any other is drawn anew: one too large only in pixels at the largest size that
// fits, as a PNG when that is small enough, else as a JPEG (white under what is transparent) that gets smaller, round by
// round, until it is. A canvas that cannot be drawn (toDataURL gives 'data:,') counts as too large. drawn: the picture
// was drawn anew. The type is the one its first bytes say (files/image-size.js imageType), not the one its name gives:
// the services refuse a PNG sent as image/jpeg, and bytes that are none of IMG under any type (a BMP named .png, an AVIF
// named .jpg, which the browser decodes all the same), so such a picture is drawn anew. One kept as it is is decoded
// first: one that cannot be drawn (its data broken) is refused by the services too, so it goes as a file (readFile), as
// one this browser cannot read does. A refused picture would go with every later message of the chat, and stop each of
// them.
const fits = d => !!d && Math.max(d.width, d.height) <= MAX_SIDE && d.width * d.height <= MAX_AREA;
const decode = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('cannot decode')); i.src = url; });
// Whether the browser can draw all of it: an <img> loads a picture with broken data all the same (its header is enough),
// createImageBitmap does not.
const drawable = async f => { if (typeof createImageBitmap !== 'function') return; try { (await createImageBitmap(f)).close(); } catch { throw new Error('cannot decode'); } };
async function fitImage(f) {
  const first = new Uint8Array(await readAs(f.slice(0, HEAD), 'readAsArrayBuffer')), head = imageSize(first), known = imageType(first), type = known || f.type;
  const url = (await readAs(f, 'readAsDataURL')).replace(/^data:[^;,]*/, 'data:' + type), small = IMG.includes(type) && f.size <= IMG_BYTES;
  const img = await decode(url), seen = img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null;
  if (known && small && fits(head || seen)) { await drawable(f); return { url, type, drawn: false }; }
  const w = img.naturalWidth || 2400, h = img.naturalHeight || 2400, long = Math.max(w, h);
  // The largest longest side within MAX_SIDE and MAX_AREA; a picture too large in bytes starts at 2400 px, as before.
  const most = Math.max(1, Math.floor(long * Math.min(1, MAX_SIDE / long, Math.sqrt(MAX_AREA / (w * h)))));
  const draw = (side, type, q) => {
    const sc = Math.min(1, side / long), cv = el('canvas');
    cv.width = Math.max(1, Math.floor(w * sc)); cv.height = Math.max(1, Math.floor(h * sc));
    const g = cv.getContext('2d');
    if (g && type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); }
    if (g) g.drawImage(img, 0, 0, cv.width, cv.height);
    const out = g ? cv.toDataURL(type, q) : 'data:,';
    cv.width = cv.height = 0;                // a large canvas lets go of its memory at once
    return out.startsWith(`data:${type};base64,`) ? out : '';
  };
  if (small && type !== 'image/jpeg') {
    const out = draw(most, 'image/png');
    if (out && out.length * 0.75 <= IMG_BYTES) return { url: out, type: 'image/png', drawn: true };
  }
  let side = small ? most : Math.min(2400, most), q = 0.9, out = '';
  for (let k = 0; k < 8; k++) {
    out = draw(side, 'image/jpeg', q);
    if (out && out.length * 0.75 <= IMG_BYTES) break;
    side = Math.max(1, Math.round(side * 0.8)); q = Math.max(0.6, q - 0.07);
  }
  if (!out) throw new Error('cannot draw');
  return { url: out, type: 'image/jpeg', drawn: true };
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
// Each file shows its chip at once while it is read (app.reading; ui/composer.js draws it), and Send and Enter wait until
// it is there. Then they are read one by one: a file that is read goes into the list of the box it was attached in, also
// when that box went to another chat meanwhile (ui/drafts.js keeps the list as that chat's draft, and is told); one whose
// chip was removed meanwhile adds nothing and lets go of what was held for it. pasted: the files are texts pasted into the
// box (ui/events.js pasted); their entries say so and keep the count of their lines, which their chips show, and their
// blocks say so too (pasted: true), so that the question keeps the text as the person's own once it is sent (core/
// message.js pastedText: the downloads, the search, a shared link and the fold under the question read it).
export async function addFiles(fileList, { pasted = false } = {}) {
  const files = [...fileList], list = app.pendingFiles, entries = files.map(f => ({ name: f.name || 'file', list, gone: false }));
  if (!files.length) return;
  app.reading.push(...entries);
  renderChips(); syncSend();
  for (const [k, f] of files.entries()) {
    const e = entries[k];
    let got = {};
    if (!e.gone) { try { got = await readFile(f); } catch { got = { say: `${e.name} could not be read.` }; } }
    const at = app.reading.indexOf(e); if (at >= 0) app.reading.splice(at, 1);
    if (e.gone) { if (got.item) { letGo(got.item.block); if (got.item.block.fileRef) KEPT.delete(got.item.block.fileRef); } }
    else {
      // Read once Sleutel locked meanwhile (ui/lock.js keeps the open box for the unlock): a locked page keeps no bytes
      // (forgetKept), and says nothing of the file over the unlock dialog.
      const locked = !!S.lock && !app.vaultKey;
      if (got.item && got.item.block.fileRef && locked) KEPT.delete(got.item.block.fileRef);
      if (got.item && pasted) { const p = pastedOf({ ...got.item, pasted: true }); if (p) { Object.assign(got.item, { pasted: true, lines: p.lines }); got.item.block.pasted = true; } }
      // A text attached as a file under the name of a paste ('Pasted text 2.txt', as the chip of a pasted text downloads
      // it) says it was not pasted, so that it is never taken for a question sent before the block said pasted.
      const b = got.item && got.item.block;
      if (b && b.type === 'text' && b.pasted !== true && PASTED_NAME.test(b.fileName || '')) b.pasted = false;
      if (got.item) { e.list.push(got.item); filesChanged(e.list); }
      if (got.say && !locked) toast(got.say);
    }
    renderChips(); syncSend();
  }
}
// One file read as what it is: { item, say }, item the entry of the box ({ name, preview?, block }) or none, say a toast.
async function readFile(f) {
  const ext = extOf(f.name), name = f.name || 'file';
  if (f.size > MAX_FILE) return { say: `${name} is larger than ${MAX_FILE / MB} MB.` };
  if (f.type.startsWith('image/') && !/heic|heif/i.test(f.type + ext)) {
    try {
      const { url, type, drawn } = await fitImage(f);
      const data = url.split(',')[1];
      return { item: { name, preview: url, block: withUpId({ type: 'image', fileName: name, source: { type: 'base64', media_type: type, data } }, data.length * 0.75) },
        say: drawn ? `${name} was made smaller so the AI services accept it.` : '' };
    } catch { /* not decodable here: handled as a file below */ }
  }
  if (f.type === 'application/pdf' || ext === 'pdf') {
    // A PDF the AI services do not take is attached all the same: it goes as the text read from it on this device
    // (sandbox/fit.js makes a request that holds it fit, and such a PDF never fits one).
    const url = await readAs(f, 'readAsDataURL');
    return { item: { name, block: withUpId({ type: 'document', fileName: name, source: { type: 'base64', media_type: 'application/pdf', data: url.split(',')[1] } }, f.size) },
      say: f.size > MAX_PDF ? `${name} is ${sizeTxt(f.size)}. A PDF over about ${MAX_PDF / MB} MB is too large to send as it is, so it goes as the text read from it on this device; a scan without text cannot go.` : '' };
  }
  let txt = null, how = '';
  if (/^(docx|docm|dotx|pptx|pptm|xlsx|xlsm|odt|ods|odp|zip|jar|epub)$/.test(ext)) {
    let missing = false;
    try { txt = await officeText(f, ext === 'epub' || ext === 'jar' ? 'zip' : ext); how = ' (text taken from the file)'; } catch (e) { txt = null; missing = !!e && e.message === 'load'; }
    // Not sent as a file the services cannot read: its text is what was wanted, and a try later can read it.
    if (missing) return { say: `The zip tool did not load, so the text of ${name} could not be read. Check the connection and try again.` };
  }
  if (txt == null && f.size <= MAX_TEXT) {
    const t = await readAs(f, 'readAsText');
    if (!/\u0000/.test(t.slice(0, 8000))) txt = t;
  }
  if (txt != null) {
    const block = { type: 'text', fileName: name, text: `<file name="${name}"${how ? ' note="text extracted from the original file"' : ''}>\n${txt}\n</file>` };
    return { item: { name, block: withUpId(block, plainSize(block)) },
      say: txt.length > TEXT_SEND + TEXT_OVER ? `${name} has ${txt.length.toLocaleString('en-US')} characters. The model gets its start and its end, ${TEXT_SEND.toLocaleString('en-US')} characters in all; with the computer on, it can read the whole file there.` : '' };
  }
  if (f.size > MAX_TEXT && (/^text\/|json|xml|csv|yaml|javascript/.test(f.type) || TEXTY.test(ext))) { const ends = await textEnds(f, name); if (ends) return ends; }
  // A text file (by its type or its name) larger than MAX_TEXT is more than this page reads whole: its start and its end
// are read, as much as one request carries of a text in all (TEXT_SEND), each part cut where a line ends (else a word),
// with the line that says what was left out between them, as sandbox/fit.js cuts any long text. That is what the block
// holds and the model gets; the file itself is handed over for the Sleutel server (core/stored.js), which keeps it whole
// as any attached text, to be downloaded or fetched. null when it is no text (a NUL in its start): it then goes as a file
// the services cannot read.
async function textEnds(f, name) {
  const why = 'the file is too long to read whole on this device', rest = 'Tell the user that only the start and the end of the file were sent.';
  const room = TEXT_SEND - 400, headBytes = Math.floor(room * 0.6), tailBytes = room - headBytes;
  let head = await readAs(f.slice(0, headBytes), 'readAsText');
  if (/\u0000/.test(head.slice(0, 8000))) return null;
  let tail = await readAs(f.slice(f.size - tailBytes), 'readAsText');
  // the bytes are cut where they are: a character of UTF-8 cut in two at either end goes with the line or word it was in
  const near = i => i >= 0 && i < 2000;
  const nl = head.length - 1 - head.lastIndexOf('\n'), sp = head.length - 1 - head.lastIndexOf(' ');
  head = head.slice(0, head.length - 1 - (near(nl) && head.includes('\n') ? nl : near(sp) && head.includes(' ') ? sp : -1)).replace(/[\r\uFFFD]+$/, '');
  const tn = tail.indexOf('\n'), ts = tail.indexOf(' ');
  tail = tail.slice(near(tn) ? tn + 1 : near(ts) ? ts + 1 : 0).replace(/^\uFFFD+/, '');
  const text = `${head}\n\n[… about ${sizeTxt(f.size - headBytes - tailBytes)} left out here: ${why}. ${rest}]\n\n${tail}`;
  const block = withUpId({ type: 'text', fileName: name, text: `<file name="${name}" note="only part of the file: it is too long to read whole on this device">\n${text}\n</file>` }, f.size);
  if (block.upId && f.size <= STORE_MAX) holdFile(block.upId, f);
  return { item: { name, block },
    say: `${name} is ${sizeTxt(f.size)} of text, more than this device reads whole. Its start and its end are attached, and the model gets those.` };
}
// Binary file the services can't read (audio, video, programs, HEIC photos, …): send what is known about it. Its
  // bytes stay with this page (keptBytes above) for the sandbox and Python, up to what a command takes along at once.
  // A large one may go to the Sleutel server as it is: the file is handed over for that, to be read when it goes.
  const ref = f.size && f.size <= RUN_BYTES ? keepBytes(new Uint8Array(await readAs(f, 'readAsArrayBuffer'))) : '';
  const block = withUpId({ type: 'text', fileName: name, text: binaryLine(name, f.type || ext || 'unknown', f.size), ...(ref ? { fileRef: ref } : {}) }, f.size <= STORE_MAX ? f.size : 0);
  if (block.upId) holdFile(block.upId, f);
  return { item: { name, block }, say: `${name} can't be read by the AI services. Only its name, type and size are sent.` };
}
