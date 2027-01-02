// Running Python in the browser (Pyodide).
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { app, holdWork } from '../core/app.js';
import { answerOf, current } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { submit, tellNews } from '../chat/send.js';
import { openChat } from '../ui/navigation.js';
import { parseInfo } from '../ui/block-names.js';
import { keptBytes } from '../ui/attachments.js';
import { fileBody, isStored, storedSig } from '../core/stored-rules.js';
import { bytesOf as storedBytes } from '../core/stored.js';
import { storedText } from './mask.js';

const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
export const WANTS_PY = /python|\bcode\b|bereken|reken|analy|grafiek|plot|chart|csv|excel|xlsx|tabel|data|statist|gemiddeld|simul|calculat|average|sum\b/i;
export const CODE_HINT = 'Running code: the user can run ```python blocks in their own browser with one click (Pyodide: Python 3.12 with numpy, pandas, matplotlib, scipy, scikit-learn and the standard library; no internet, no input()). Files the user attached are in the working folder /data (text taken from Word, Excel or PowerPoint files is saved as "<name>.txt"). Charts made with matplotlib are shown automatically; files saved in /out/ can be downloaded. When a calculation, data analysis or chart helps, write one complete script that prints its results clearly.';
// A failure while Python or the packages its imports need load (the CDN could not be reached) is told as 'load', one
// after it as 'error', an error of the code. Pyodide does not throw for a package it could not fetch: it tells
// errorCallback, and the run ends there as 'load', before the code runs without the package. The worker's own line that
// makes matplotlib draw into pictures is left out when matplotlib is not there (code with a .plot( of its own).
const PY_WORKER = `
let py = null;
self.onmessage = async e => {
  const { code, files, base } = e.data, send = (t, x) => self.postMessage({ t, x });
  let loading = true;
  try {
    if (!py) { send('status', 'Loading Python (the first time takes a moment)…'); importScripts(base + 'pyodide.js'); py = await loadPyodide({ indexURL: base }); }
    py.setStdout({ batched: s => send('out', s + '\\n') }); py.setStderr({ batched: s => send('err', s + '\\n') });
    send('status', 'Loading packages…');
    const failed = [];
    await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: s => failed.push(String(s)) });
    if (failed.length) throw new Error(failed.join('\\n'));
    loading = false;
    for (const d of ['/data', '/out']) { try { py.FS.mkdirTree(d); } catch {} }
    for (const f of py.FS.readdir('/out')) if (f !== '.' && f !== '..') { try { py.FS.unlink('/out/' + f); } catch {} }
    for (const f of files) py.FS.writeFile('/data/' + f.name, f.bytes);
    py.FS.chdir('/data');
    let mpl = /matplotlib|pyplot|seaborn|\\.plot\\(|\\.hist\\(/.test(code);
    if (mpl) { try { await py.runPythonAsync("import matplotlib\\nmatplotlib.use('AGG')"); } catch { mpl = false; } }
    send('status', 'Running…');
    const r = await py.runPythonAsync(code);
    let shown = ''; try { if (r !== undefined && r !== null) shown = String(r); } catch {} if (r && r.destroy) r.destroy();
    let imgs = [];
    if (mpl) { const l = await py.runPythonAsync("import io, base64\\nimport matplotlib.pyplot as _p\\n_l = []\\nfor _n in _p.get_fignums():\\n    _b = io.BytesIO(); _p.figure(_n).savefig(_b, format='png', dpi=110, bbox_inches='tight'); _l.append(base64.b64encode(_b.getvalue()).decode())\\n_p.close('all')\\n_l"); imgs = l.toJs(); l.destroy(); }
    const out = py.FS.readdir('/out').filter(f => f !== '.' && f !== '..').map(f => ({ name: f, bytes: py.FS.readFile('/out/' + f) }));
    send('done', { shown, imgs, files: out });
  } catch (err) { send(loading ? 'load' : 'error', String((err && err.message) || err)); }
};`;
// The worker does not run with the page's origin, which would let the code read this browser's storage and call
// Sleutel's API with the person's cookie. It runs in a hidden frame of its own, sandbox allow-scripts alone: an origin
// of its own ('null'), with no storage and no cookie. The frame's policy, which its worker takes over, lets it load and
// fetch only Pyodide's folder (its files and its packages) and run WebAssembly; it names no 'unsafe-eval', as Pyodide
// runs without it. The frame's relay passes each message of the worker to the page stamped with the id of the run it
// was given, which the code cannot choose, and takes a run only from the page.
const PY_POLICY = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${PYODIDE}; worker-src blob:; connect-src ${PYODIDE}`;
const inScript = v => JSON.stringify(v).replace(/</g, '\\u003c');   // a value as JavaScript that no </script> can end early
const PY_RELAY = `const W = ${inScript(PY_WORKER)}, BASE = ${inScript(PYODIDE)};
let w = null, run = 0;
const tell = (t, x) => parent.postMessage({ sleutelPy: run, t, x }, PAGE);
addEventListener('message', e => {
  const d = e.data;
  if (e.source !== parent || e.origin !== PAGE || !d || typeof d.run !== 'number') return;
  run = d.run;
  if (!w) {
    try { w = new Worker(URL.createObjectURL(new Blob([W], { type: 'text/javascript' }))); } catch { tell('error', 'This browser cannot run Python here.'); return; }
    w.onmessage = m => { if (m.data && typeof m.data.t === 'string') tell(m.data.t, m.data.x); };
    w.onerror = m => { tell('error', (m && m.message) || 'Python stopped working.'); w.terminate(); w = null; };
  }
  w.postMessage({ code: d.code, files: d.files, base: BASE });
});`;
const pyPage = () => `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PY_POLICY}"><script>const PAGE = ${inScript(location.origin)};\n${PY_RELAY}</script>`;
// The frame, made at the first Run and kept in the body, so that a redraw of the thread keeps it and the Python it
// loaded. Stop and the time limit take it away, which ends its worker; the next Run makes a new one. A frame serves
// one chat: what a run leaves in it (Python's globals, the files in /data, a hook or a timer its code set in the
// worker) stays with that chat, so the code of one chat never reads the files of another, a private one included,
// nor speaks for its runs. A run of another chat takes the frame away first, when no run is in it (one at a time);
// it costs that run a new load of Python.
let pyFrame = null, pyRuns = 0, pyHeard = false;
const PY_WAIT = new Map();   // run id -> { frame, take(t, x), end(result) } of a run that waits for its answer
// Runs go to the frame one at a time, in the order they were asked for: the relay stamps what the worker says with
// the run it was given last, and a worker given a second run before the first ended would mix the two. A run that
// waits for its turn says so, and can be stopped while it waits; the 3 minutes of a run count from its turn.
const PY_QUEUE = [];         // runs that wait for their turn: { start(), over }
let pyNow = null;            // the run in the frame now
function pyNext() { if (!pyNow && PY_QUEUE.length) { pyNow = PY_QUEUE.shift(); pyNow.start(); } }
function pythonFrame(owner) {
  if (pyFrame && pyFrame.owner !== owner) dropFrame(pyFrame);
  if (pyFrame) return pyFrame;
  if (!pyHeard) { pyHeard = true; addEventListener('message', fromPython); }   // one listener for every frame and run
  const f = el('iframe', 'py-frame'); f.setAttribute('sandbox', 'allow-scripts'); f.srcdoc = pyPage();
  const frame = { el: f, owner, ready: new Promise(r => f.addEventListener('load', r, { once: true })) };
  document.body.appendChild(f); frame.win = f.contentWindow;
  return pyFrame = frame;
}
// A message is taken only from the frame that runs it, and only for a run that waits for one.
function fromPython(e) {
  const d = e.data, run = d && typeof d === 'object' ? PY_WAIT.get(d.sleutelPy) : null;
  if (run && e.source === run.frame.win) run.take(d.t, d.x);
}
// Takes the frame away; a run still going on in it ends. Runs that wait for their turn are not in it yet.
function dropFrame(frame) {
  frame.el.remove(); if (pyFrame === frame) pyFrame = null;
  for (const run of [...PY_WAIT.values()]) if (run.frame === frame) run.end({ error: 'Python stopped before this run ended. Run it again.' });
}
// What a run gives back is used only as what it should be: text as strings, pictures as base64, files as a name and
// bytes. Anything else in it is left out.
const isText = x => typeof x === 'string';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const doneOf = x => { const o = x && typeof x === 'object' ? x : {};
  return { shown: isText(o.shown) ? o.shown : '', imgs: Array.isArray(o.imgs) ? o.imgs.filter(b => isText(b) && BASE64.test(b)) : [],
    files: Array.isArray(o.files) ? o.files.filter(f => f && isText(f.name) && f.name && f.bytes instanceof Uint8Array).map(f => ({ name: f.name, bytes: f.bytes })) : [] }; };
// RUN_EL: chat id + ':' + codeHash -> [{ chat, m, box }], the boxes of the blocks of a chat that hold this code, as
// drawn last: a reply often gives the code of an earlier reply again, whole. Each shows the result kept in its own
// message; a run of the code goes on under each of them (RUNS, one for each chat and code).
const RUNS = new Map(), RUN_EL = new Map(), RUN_FILES = new Map(), RUN_MAX = 20e6;
// What a box shows of a run's output, the last 20,000 characters, is all that is held of it, while it runs and in the
// message, and the charts and files of a run are kept up to 2 MB of base64 together, the charts first: a block that
// prints 50 MB or makes a chart of 30 MB would be saved with the chat, and a chat that large can no longer be written
// to this browser's storage, nor can any chat after it. A file over what is left is held only while this page is open
// (RUN_FILES). Runs of many blocks still add up: when the storage is full, core/local.js leaves their charts and files
// out of it, and the box says so (r.slim).
const RUN_KEEP = 20000, IMG_KEEP = 2e6, tail = s => s.length > RUN_KEEP ? s.slice(-RUN_KEEP) : s;
const codeHash = t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + t.length.toString(36); };
// The blocks of Python of a reply, read as ui/markdown.js reads them, with its parser and as its fallback splits the
// text at the fences (whichever drew the reply); pythonBlock below takes the same languages.
const PY_LANG = /^(python|py|python3)$/i, isPy = info => PY_LANG.test(parseInfo(info).lang);
function pythonCodes(m) {
  const text = answerOf(m), codes = [];
  if (window.marked) { try { marked.walkTokens(marked.lexer(text), t => { if (t.type === 'code' && isPy(t.lang)) codes.push(t.text.replace(/\n$/, '')); }); } catch {} }
  text.split(/```/).forEach((part, i) => { const nl = part.indexOf('\n'); if (i % 2 && nl > -1 && isPy(part.slice(0, nl))) codes.push(part.slice(nl + 1).replace(/\n$/, '')); });
  return codes;
}
const holds = (m, key) => !!m && m.role === 'assistant' && pythonCodes(m).some(c => codeHash(c) === key);
// The chat and the message of a run as they are kept now. A sync pull can put new copies of them in their place while
// the code runs: the chat is found again by its id, and the message at its place in it, or else the one that holds
// the block (as features/visuals.js whereNow finds a picture's). null: the chat is gone (deleted, or a private chat
// that was closed), or no message of it holds the block any more.
function whereNow(chat, m, key) {
  const c = app.chats.find(x => x.id === chat.id); if (!c) return null;
  const i = chat.messages.indexOf(m);
  if (i > -1 && (c.messages[i] === m || holds(c.messages[i], key))) return { chat: c, m: c.messages[i] };
  const found = [...c.messages].reverse().find(x => holds(x, key));
  return found ? { chat: c, m: found } : null;
}
// Base64 to bytes, once for each attached file (by its source), and only when they go somewhere: runFiles is asked
// again for every command, and the sandbox gets a file once (sandbox/tool.js).
const b64ToBytes = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
const DECODED = new WeakMap();
const bytesOf = source => { let u = DECODED.get(source); if (!u) DECODED.set(source, u = b64ToBytes(source.data)); return u; };
const b64Size = d => Math.floor(d.length * 3 / 4) - (d.endsWith('==') ? 2 : d.endsWith('=') ? 1 : 0);
// The signature of an attached file: the same for the same name and contents, and another one when the contents
// change, also to contents of the same length. It is made from the base64 or the text of the file, without decoding
// it: a hash of that, with the name and the size. data: a string, or bytes.
export const fileSig = (name, size, data) => { let h = 0x811c9dc5; const t = typeof data === 'string'; for (let i = 0; i < data.length; i++) { h ^= t ? data.charCodeAt(i) : data[i]; h = Math.imul(h, 0x01000193); } return `${name}:${size}:${(h >>> 0).toString(36)}`; };
// Made once for each block of a message (and each name it goes by): a chat can hold large files. A block that may go
// to the Sleutel server is known by the id it was attached with, which its reference keeps (core/stored-rules.js
// storedSig): the computer does not get the same file again once the chat holds the reference.
const SIGS = new WeakMap();
const sigOf = (b, name, size, data) => {
  const s = SIGS.get(b); if (s && s.name === name) return s.sig;
  const sig = typeof b.upId === 'string' && b.upId ? `${name}:up:${b.upId}` : fileSig(name, size, data); SIGS.set(b, { name, sig }); return sig;
};
// A file as runFiles gives it: its name, size and signature at once, its bytes only when asked for.
const lazyFile = (name, size, sig, make) => { let bytes = null; return { name, size, sig, get bytes() { return bytes || (bytes = make()); } }; };
export const bytesToB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
// The line of text that stands in for a file the services cannot read (ui/attachments.js), also in a chat from before
// its bytes were kept.
const STAND_IN = /^<file [^>]*>\[This is a binary file\. /;
// The files attached in a chat, as the sandbox and Python get them: a text file as its text (the text taken from a
// Word, Excel or PowerPoint file as "<name>.txt"), a picture and a PDF with their own bytes, and a file the services
// cannot read with the bytes this page keeps of it (ui/attachments.js keptBytes). A file whose contents this browser
// does not have is listed in missing, never put there as the line of text that stands in for it: such a file attached
// before this page was loaded, or on another device, and a picture or a PDF that a full storage could not keep.
// Each file comes as { name, size, sig, bytes }: its signature (fileSig) and size without decoding it, its bytes when
// they are read. masked: the privacy mask is on, and what it holds back from the service stays out of reach of the model here too, as
// a command could print it back: pictures, files the services cannot read and PDFs without text read on this device
// are listed in held ({ name, size }). A PDF whose text was read on this device goes as "<name>.txt", listed in asText:
// its text as it is, as a text file goes. The mask read it for names before it went to the service, and what a command
// prints is read and masked again (sandbox/tool.js), while the commands themselves come with the real values.
// The name a file attached to a message has on the computer and in Python (/workspace/data/<name>): a text taken from a
// Word, Excel or PowerPoint file is "<name>.txt".
export const runName = b => { const name = String(b.fileName || '').split('/').pop().replace(/[^\w.\- ()]+/g, '_') || 'file';
  const office = isStored(b) ? b.stored.kind === 'text' && !!b.stored.how : b.type === 'text' && /^<file [^>]*note="text extracted/.test(b.text || '');
  return office ? name + '.txt' : name; };
// A file kept on the Sleutel server (core/stored.js) comes as { name, size, sig, load(signal) }: its bytes are fetched
// when it goes (sandbox/tool.js and runPython wait for them), or taken from what this page holds of it. Under the mask
// what it holds back stays out, as for a file in the chat: a picture, a file the services cannot read, a PDF whose text
// was not read on this device; a PDF whose text was read goes as "<name>.txt".
function storedFile(b, name, masked, { map, held, asText }) {
  const s = b.stored, enc = new TextEncoder(), kept = s.kind === 'binary' && keptBytes(b.fileRef);
  const one = n => ({ name: n, size: s.size, sig: storedSig(n, s), load: kept ? async () => kept : signal => storedBytes(s, { signal }) });
  if (s.kind === 'text') { const as = runName(b); map.set(as, { ...one(as), load: async signal => enc.encode(fileBody(new TextDecoder().decode(await storedBytes(s, { signal })))) }); return; }
  if (!masked) { map.set(name, one(name)); return; }
  const t = s.kind === 'document' ? storedText(b) : '';
  if (t && t.replace(/--- page \d+ ---/g, '').trim()) { map.set(name + '.txt', lazyFile(name + '.txt', undefined, storedSig(name + '.txt', s), () => enc.encode(t))); asText.add(name); return; }
  held.set(name, { name, size: s.size, sig: storedSig(name, s) });
}
export function runFiles(chat, masked = false) {
  const map = new Map(), enc = new TextEncoder(), held = new Map(), missing = new Set(), asText = new Set();
  chat.messages.forEach(m => m.role === 'user' && (m.content || []).forEach(b => {
    if (!b.fileName || b.web) return;
    const name = runName({ fileName: b.fileName });
    // Each file this block gives also has the name it was attached with (raw), with the '.txt' it gets here: under the
    // privacy mask sandbox/tool.js masks that, before the rule for names takes letters such as ë out of it.
    const keys = [name, runName(b), name + '.txt'], had = keys.map(k => map.get(k));
    if (isStored(b)) storedFile(b, name, masked, { map, held, asText });
    else if (b.type === 'text' && (b.dropped || b.fileRef || STAND_IN.test(b.text || ''))) {
      const bytes = b.dropped ? null : keptBytes(b.fileRef), sig = bytes && sigOf(b, name, bytes.length, bytes);
      if (!bytes) missing.add(name); else if (masked) held.set(name, { name, size: bytes.length, sig }); else map.set(name, lazyFile(name, bytes.length, sig, () => bytes));
    } else if (b.type === 'text') {
      const as = runName(b);
      const text = () => b.text.replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>\s*$/, ''), bytes = () => enc.encode(text());
      map.set(as, lazyFile(as, undefined, sigOf(b, as, b.text.length, b.text), bytes));
    } else if (!b.source || typeof b.source.data !== 'string') return;
    else if (!masked) map.set(name, lazyFile(name, b64Size(b.source.data), sigOf(b, name, b64Size(b.source.data), b.source.data), () => bytesOf(b.source)));
    else if (b.type === 'document' && typeof b.localText === 'string' && b.localText.replace(/--- page \d+ ---/g, '').trim()) {
      map.set(name + '.txt', lazyFile(name + '.txt', undefined, sigOf(b, name + '.txt', b.localText.length, b.localText), () => enc.encode(b.localText))); asText.add(name);
    } else held.set(name, { name, size: b64Size(b.source.data), sig: sigOf(b, name, b64Size(b.source.data), b.source.data) });
    keys.forEach((k, i) => { const f = map.get(k); if (f && f !== had[i]) f.raw = String(b.fileName).split('/').pop() + k.slice(name.length); });
  }));
  // The size of a text is that of its bytes, which are made when it is first asked for.
  const files = [...map.values()].map(f => f.size !== undefined ? f : Object.defineProperty(f, 'size', { get: () => f.bytes.length, enumerable: true }));
  files.missing = [...missing].filter(n => !map.has(n) && !held.has(n));
  if (masked) { files.held = [...held.values()].filter(f => !map.has(f.name)); files.asText = [...asText]; }
  return files;
}
export function runUi(chat, m, code, tools, wrap) {
  const key = codeHash(code), id = chat.id + ':' + key;
  const b = el('button', 'code-copy', I.play + '<span>Run</span>'); b.type = 'button'; b.title = 'Run this Python code in your browser';
  b.addEventListener('click', () => runPython(chat, m, key, code)); tools.prepend(b);
  const out = el('div', 'run-out'); out.hidden = true; wrap.appendChild(out);
  // The boxes of an earlier draw are let go: they are out of the page, and not in the message this one is drawn in (a
  // message is put in the thread once it is drawn whole, ui/thread.js, so a reply that holds the code twice keeps both).
  const root = out.getRootNode(), boxes = (RUN_EL.get(id) || []).filter(x => x.box.isConnected || x.box.getRootNode() === root);
  const at = { chat, m, box: out }; boxes.push(at); RUN_EL.set(id, boxes);
  paintBox(at, key, code);
}
// For the list of block kinds that main.js gives to ui/markdown.js: a finished block of Python in a message can be run.
export const pythonBlock = {
  wants: b => b.final && !!b.ctx && PY_LANG.test(b.lang || ''),
  buttons: () => [],       // runUi puts the Run button in front of the others itself
  extend: (b, frame) => runUi(b.ctx.chat, b.ctx.m, b.raw, frame.tools, frame.wrap),
};
// A run's news is painted at most once a frame, into the boxes of each run that has some.
const PAINTS = new Map(); let runRaf = 0;
function paintSoon(id, key, code) {
  PAINTS.set(id, [id, key, code]);
  if (!runRaf) runRaf = requestAnimationFrame(() => { runRaf = 0; const all = [...PAINTS.values()]; PAINTS.clear(); all.forEach(a => paintRun(...a)); });
}
// Paints every box of the code in a chat (RUN_EL). shown: { m, r }, the result r under the boxes of message m.
function paintRun(id, key, code, shown = null) {
  for (const at of RUN_EL.get(id) || []) paintBox(at, key, code, shown && shown.m === at.m ? shown.r : undefined);
}
// What the box of a run that did not end by itself says (r.end): Python could not be loaded (while this device is offline,
// that; else the CDN of Pyodide could not be reached), it did not finish loading within the time limit of PY_LIMIT (the
// CDN answered too slowly), it was stopped, or it passed that limit while it ran.
const PY_HOST = new URL(PYODIDE).host, PY_LIMIT = 180000;
const ENDS = {
  load: () => typeof navigator !== 'undefined' && navigator.onLine === false ? 'Python could not be loaded: this device is offline. Choose Run again once it is back online.'
    : `Python could not be loaded in this browser: ${PY_HOST} could not be reached. Check the connection, then choose Run again.`,
  slow: () => `Python did not finish loading within 3 minutes: ${PY_HOST} answered too slowly. Choose Run again once the connection is faster.`,
  stop: () => 'You stopped the code.',
  time: () => 'The code was stopped after 3 minutes, the longest a run may take in the browser.',
};
const endOf = r => (r && Object.prototype.hasOwnProperty.call(ENDS, r.end) ? r.end : '');
// Paints one box, and keeps the focus in it: a button of the box that had it (Stop or Run again pressed with the
// keyboard) is gone once the box is drawn anew, so the focus goes to the button of the same name, else to Stop while the
// code runs, else to Run again, without scrolling the thread.
function paintBox(at, key, code, r) {
  const { box } = at, a = document.activeElement, had = a && a !== box && box.contains(a) ? a.textContent : null;
  drawBox(at, key, code, r);
  if (had === null || box.hidden) return;
  const buttons = [...box.querySelectorAll('button')];
  const to = buttons.find(b => b.textContent === had) || buttons.find(b => b.textContent === 'Stop') || buttons.find(b => b.textContent === 'Run again');
  if (to && to !== document.activeElement) to.focus({ preventScroll: true });
}
// A button named as it reads: the thread puts the focus back on the button of that name when it draws the reply anew
// (ui/thread.js focusOn), as it does after Send the result to Sleutel, once the question is in.
const named = b => { b.setAttribute('aria-label', b.textContent); return b; };
// The status line of a run going on, by the run it is of: the line is drawn once and then only its words change, so its
// Stop button stays the one that has the focus.
const LIVE_EL = new WeakMap();
let runDesc = 0;
// Draws one box: the run going on, or the result kept in its message. A box is drawn also while it is not in the
// page yet: a message is put in the thread once it is drawn whole (ui/thread.js), so a kept result shows after every
// redraw, chat switch and reload.
function drawBox({ chat, m, box }, key, code, r = m.runs && m.runs[key]) {
  const id = chat.id + ':' + key, live = RUNS.get(id);
  if (live) {
    box.hidden = false;
    let st = box.firstElementChild;
    if (!st || LIVE_EL.get(st) !== live) {
      box.textContent = '';
      st = el('div', 'run-status'); st.innerHTML = '<span class="live-dot"></span>'; st.append(el('span'), named(pbtn('Stop', () => live.stop && live.stop(), 'btn')));
      LIVE_EL.set(st, live); box.appendChild(st);
    }
    st.children[1].textContent = live.status;
    let p = st.nextElementSibling;
    if (live.out || live.err) { if (!p) { p = el('pre'); box.appendChild(p); } p.textContent = (live.out + live.err).slice(-RUN_KEEP); } else if (p) p.remove();
    return;
  }
  box.textContent = ''; box.hidden = !r; if (box.hidden) return;
  if (r.out && r.out.trim()) { const p = el('pre', 'run-text'); p.textContent = r.out.slice(-RUN_KEEP); box.appendChild(p); }
  if (r.err) { const p = el('pre', 'run-err'); p.textContent = r.err.slice(-6000); box.appendChild(p); }
  (r.imgs || []).forEach(src => { const img = el('img'); img.src = src; img.alt = 'Chart made by the code'; box.appendChild(img); });
  const end = endOf(r), desc = [];
  if (end) { const p = el('p', 'run-gone'); p.textContent = ENDS[end](); p.id = 'run-desc-' + (++runDesc); desc.push(p.id); box.appendChild(p); }
  if (r.slim) { const p = el('p', 'run-gone'); p.textContent = 'Its charts and files were not kept, as this browser\'s storage was full. Run the code again to see them.'; box.appendChild(p); }
  const row = el('div', 'run-row'), meta = el('span', 'run-meta'), took = r.ms ? `, ${(r.ms / 1000).toFixed(1)} s` : '';
  meta.textContent = end === 'load' || end === 'slow' ? 'Did not run' : end ? `Stopped in your browser${took}` : `${r.err ? 'Stopped with an error' : 'Ran'} in your browser${took}`; row.appendChild(meta);
  meta.id = 'run-desc-' + (++runDesc); desc.push(meta.id);
  (r.files || []).forEach(f => row.appendChild(pbtn(`⤓ ${f.name}`, () => {
    const bytes = f.b64 ? b64ToBytes(f.b64) : RUN_FILES.get(id + ':' + f.name); if (!bytes) { toast('This file was too big to keep. Run the code again.'); return; }
    const url = URL.createObjectURL(new Blob([bytes])), a = el('a'); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, 'code-copy')));
  // Run again, where the focus goes when a run ends, says how it ended to a screen reader.
  const again = named(pbtn('Run again', () => runPython(chat, m, key, code), 'code-copy')); again.setAttribute('aria-describedby', desc.join(' ')); row.appendChild(again);
  // Python that could not be loaded and a Stop ask nothing of the model: the code was not wrong.
  const ask = end === 'time' ? 'Ask Sleutel about it' : end ? '' : r.err ? 'Ask Sleutel to fix it' : 'Send the result to Sleutel';
  if (ask) row.appendChild(named(pbtn(ask, () => sendRun(chat, r), 'code-copy')));
  box.appendChild(row);
}
// A code block of the output or the error: its fence one longer than any run of backticks in it, so that a line of ```
// the code printed cannot end it (features/links.js reads no link inside a block, and the reply draws it whole).
const fenced = t => { const f = '`'.repeat((t.match(/`+/g) || []).reduce((n, x) => Math.max(n, x.length + 1), 3)); return `${f}\n${t}\n${f}`; };
// The result of a run goes as a message of its own (chat/send.js submit with { text, files }), with up to three of its
// charts: what the person typed and attached in the message box stays there, for the message they were writing. A run
// stopped by the time limit asks why, with what it printed so far. While a reply is being written in this chat it waits;
// in another chat submit leaves that reply alone and says where it is being written.
function sendRun(chat, r) {
  if (app.streaming && app.streaming.chatId === chat.id) { toast('Wait until the reply is finished'); return; }
  if (current() !== chat) openChat(chat.id);
  const lead = endOf(r) === 'time' ? 'The code did not finish within 3 minutes in my browser, so it was stopped. Find out why (a loop that never ends, or too much work for the browser) and give the complete corrected code.'
    : r.err ? 'The code stopped with an error. Fix it and give the complete corrected code.' : 'I ran the code. Here is the result; explain what it means.';
  const text = lead
    + (r.out && r.out.trim() ? `\n\nOutput:\n${fenced(r.out.trim().slice(-6000))}` : '') + (r.err ? `\n\nError:\n${fenced(r.err.slice(-4000))}` : '')
    + ((r.files || []).length ? `\n\nFiles made: ${r.files.map(f => f.name).join(', ')}` : '');
  const files = (r.imgs || []).slice(0, 3).map((src, k) => ({ type: 'image', fileName: `chart-${k + 1}.png`, source: { type: 'base64', media_type: 'image/png', data: src.split(',')[1] } }));
  submit({ text, files });
}
// A run is work of the page (core/app.js holdWork) from its start to its end, also when it is stopped, passes its limit or
// does not load: the screen of the device stays on meanwhile (features/awake.js).
async function runPython(chat, m, key, code) {
  if (RUNS.has(chat.id + ':' + key)) return;
  const letGo = holdWork('python');
  try { await runOnce(chat, m, key, code); } finally { letGo(); }
}
async function runOnce(chat, m, key, code) {
  const id = chat.id + ':' + key; if (RUNS.has(id)) return;
  const live = { status: 'Starting Python…', out: '', err: '' }; RUNS.set(id, live); paintRun(id, key, code);
  const repaint = () => paintSoon(id, key, code);
  const t0 = Date.now();
  // The files of the chat; those kept on the Sleutel server are fetched first (at most 20 MB each, as the computer takes
  // them). A file whose contents this browser no longer has, one that could not be fetched and one that is larger are not
  // among them, and the output says so first.
  const given = runFiles(chat), inputs = [], unfetched = [], big = [], them = (a, it, they) => a.length === 1 ? it : they;
  if (given.some(f => f.load)) { live.status = 'Fetching the attached files from the Sleutel server…'; repaint(); }
  for (const f of given) {
    if (!f.load) { inputs.push({ name: f.name, bytes: f.bytes }); continue; }
    if (f.size > RUN_MAX) { big.push(f.name); continue; }
    try { inputs.push({ name: f.name, bytes: await f.load() }); } catch { unfetched.push(f.name); }
  }
  const gone = given.missing, said = [
    gone.length ? `Not among the files of this run, as this browser no longer has ${them(gone, 'its', 'their')} contents (attach ${them(gone, 'it', 'them')} again): ${gone.join(', ')}` : '',
    unfetched.length ? `Not among the files of this run, as ${them(unfetched, 'it', 'they')} could not be fetched from the Sleutel server: ${unfetched.join(', ')}` : '',
    big.length ? `Not among the files of this run, as ${them(big, 'it is', 'they are')} larger than ${RUN_MAX / 1e6} MB: ${big.join(', ')}` : ''].filter(Boolean);
  const run = ++pyRuns;
  const res = await new Promise(resolve => {
    let timer = 0, frame = null, ran = false;
    const job = { over: false, start };
    // Ends the run, once. The next run in the queue goes once this one has left the frame (pyNext).
    const end = r => {
      if (job.over) return; job.over = true; clearTimeout(timer); PY_WAIT.delete(run);
      const i = PY_QUEUE.indexOf(job); if (i > -1) PY_QUEUE.splice(i, 1);
      if (pyNow === job) pyNow = null;
      resolve(r);
    };
    // Stop and the time limit take the frame away, which ends its worker. A run that still waits has no frame yet,
    // and the run before it goes on. why: 'stop', 'time', or 'slow' for the limit reached before the worker said
    // Running… (ran): Python or its packages did not finish loading in time, and the code never began.
    const stop = why => { if (job.over) return; const f = frame; end(why === 'slow' ? { slow: true } : { stopped: why }); if (f) dropFrame(f); pyNext(); };
    function start() {
      frame = pythonFrame(chat.id); live.status = 'Starting Python…'; repaint();
      timer = setTimeout(() => stop(ran ? 'time' : 'slow'), PY_LIMIT);
      PY_WAIT.set(run, { frame, end: r => { end(r); pyNext(); }, take: (t, x) => {
        if (t === 'done') { end(doneOf(x)); pyNext(); }
        else if (t === 'error') { end({ error: isText(x) ? x : 'Python stopped working.' }); pyNext(); }
        else if (t === 'load') { end({ load: true }); pyNext(); }
        else if (!isText(x)) return;
        else if (t === 'status') { live.status = x; if (x === 'Running…') ran = true; } else if (t === 'out') live.out = tail(live.out + x); else if (t === 'err') live.err = tail(live.err + x); else return;
        repaint();
      } });
      // The frame's origin is its own ('null'), so the message cannot name it; only this frame's relay reads it.
      frame.ready.then(() => { if (PY_WAIT.has(run)) frame.win.postMessage({ run, code, files: inputs }, '*'); });
    }
    live.stop = () => stop('stop');
    if (said.length) live.out = said.join('\n') + '\n';
    PY_QUEUE.push(job);
    if (pyNow) { live.status = 'Waiting for the run before it'; repaint(); }
    pyNext();
  });
  // The first 6 charts, as far as they fit in IMG_KEEP; the output says how many of them did not. The files share
  // what is left of it, in bytes (4 characters of base64 for 3 bytes).
  const charts = (res.imgs || []).slice(0, 6), imgs = []; let room = IMG_KEEP;
  for (const b of charts) if (b.length <= room) { imgs.push(b); room -= b.length; }
  let budget = Math.floor(room * 3 / 4);
  const files = (res.files || []).map(f => { const keep = f.bytes.length <= budget; budget -= keep ? f.bytes.length : 0; if (!keep) RUN_FILES.set(id + ':' + f.name, f.bytes); return { name: f.name, size: f.bytes.length, ...(keep ? { b64: bytesToB64(f.bytes) } : {}) }; });
  const errText = [live.err.trim(), res.error ? String(res.error).replace(/^PythonError:\s*/, '').trim() : ''].filter(Boolean).join('\n');
  const left = charts.length - imgs.length;
  const out = live.out + (res.shown ? res.shown + '\n' : '') + (!res.error && live.err.trim() ? live.err : '')   // warnings
    + (left ? `${left === 1 ? '1 chart is' : left + ' charts are'} not shown, as the charts of a run are kept up to ${IMG_KEEP / 1e6} MB in all.\n` : '');
  // A run that did not end by itself says how (end), and has no error: the code was not wrong.
  const ended = res.load ? 'load' : res.slow ? 'slow' : res.stopped === 'stop' || res.stopped === 'time' ? res.stopped : '';
  const r = { out: tail(out), err: res.error ? errText.slice(-6000) : '', imgs: imgs.map(b => 'data:image/png;base64,' + b), files, ms: Date.now() - t0, at: Date.now(), ...(ended ? { end: ended } : {}) };
  RUNS.delete(id); PAINTS.delete(id);
  // Into the chat and the message as they are kept now: a result written into a copy that a pull replaced would be
  // lost. Of a chat that is gone the result is only shown.
  const at = whereNow(chat, m, key), into = at ? at.m : m;
  into.runs = into.runs || {}; into.runs[key] = r; if (at) saveChats();
  // Each box shows its own message's result again. The new one goes under the boxes of the message it was kept in, or,
  // while that message is not drawn (a pull put a new copy of the chat in place), under those of the block it ran from.
  paintRun(id, key, code, { m: (RUN_EL.get(id) || []).some(x => x.m === into) ? into : m, r });
  if (app.currentId === chat.id) tellNews(chat.id, runNews(r));
}
// How a run in the open chat ended, in the status line for screen readers outside the thread (chat/send.js tellNews), as
// the thread is no live region: what it printed first ('Ran in your browser: …', at most 300 characters), the last line
// of its error, or why it did not end by itself, in the words of its box (ENDS).
const NEWS_MOST = 300;
const newsText = t => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > NEWS_MOST ? s.slice(0, NEWS_MOST).trimEnd() + '…' : s; };
function runNews(r) {
  const end = endOf(r);
  if (end) return ENDS[end]();
  if (r.err) { const last = newsText(r.err.split('\n').filter(l => l.trim()).pop()); return 'Stopped with an error in your browser' + (last ? ': ' + last : '.'); }
  const out = newsText(r.out);
  return out ? 'Ran in your browser: ' + out : 'Ran in your browser.';
}
