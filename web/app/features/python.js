// Running Python in the browser (Pyodide).
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { submit } from '../chat/send.js';
import { openChat } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';

const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
export const WANTS_PY = /python|\bcode\b|bereken|reken|analy|grafiek|plot|chart|csv|excel|xlsx|tabel|data|statist|gemiddeld|simul|calculat|average|sum\b/i;
export const CODE_HINT = 'Running code: the user can run ```python blocks in their own browser with one click (Pyodide: Python 3.12 with numpy, pandas, matplotlib, scipy, scikit-learn and the standard library; no internet, no input()). Files the user attached are in the working folder /data (text taken from Word, Excel or PowerPoint files is saved as "<name>.txt"). Charts made with matplotlib are shown automatically; files saved in /out/ can be downloaded. When a calculation, data analysis or chart helps, write one complete script that prints its results clearly.';
const PY_WORKER = `
let py = null;
self.onmessage = async e => {
  const { code, files, base } = e.data, send = (t, x) => self.postMessage({ t, x });
  try {
    if (!py) { send('status', 'Loading Python (the first time takes a moment)…'); importScripts(base + 'pyodide.js'); py = await loadPyodide({ indexURL: base }); }
    py.setStdout({ batched: s => send('out', s + '\\n') }); py.setStderr({ batched: s => send('err', s + '\\n') });
    send('status', 'Loading packages…');
    await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: () => {} });
    for (const d of ['/data', '/out']) { try { py.FS.mkdirTree(d); } catch {} }
    for (const f of py.FS.readdir('/out')) if (f !== '.' && f !== '..') { try { py.FS.unlink('/out/' + f); } catch {} }
    for (const f of files) py.FS.writeFile('/data/' + f.name, f.bytes);
    py.FS.chdir('/data');
    const mpl = /matplotlib|pyplot|seaborn|\\.plot\\(|\\.hist\\(/.test(code);
    if (mpl) await py.runPythonAsync("import matplotlib\\nmatplotlib.use('AGG')");
    send('status', 'Running…');
    const r = await py.runPythonAsync(code);
    let shown = ''; try { if (r !== undefined && r !== null) shown = String(r); } catch {} if (r && r.destroy) r.destroy();
    let imgs = [];
    if (mpl) { const l = await py.runPythonAsync("import io, base64\\nimport matplotlib.pyplot as _p\\n_l = []\\nfor _n in _p.get_fignums():\\n    _b = io.BytesIO(); _p.figure(_n).savefig(_b, format='png', dpi=110, bbox_inches='tight'); _l.append(base64.b64encode(_b.getvalue()).decode())\\n_p.close('all')\\n_l"); imgs = l.toJs(); l.destroy(); }
    const out = py.FS.readdir('/out').filter(f => f !== '.' && f !== '..').map(f => ({ name: f, bytes: py.FS.readFile('/out/' + f) }));
    send('done', { shown, imgs, files: out });
  } catch (err) { send('error', String((err && err.message) || err)); }
};`;
let pyWorker = null;
const RUNS = new Map(), RUN_EL = new Map(), RUN_FILES = new Map();
const codeHash = t => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + t.length.toString(36); };
const b64ToBytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
export const bytesToB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
// The files attached in a chat, as the sandbox and Python get them: a text file as its text (the text taken from a
// Word, Excel or PowerPoint file as "<name>.txt"), a picture, a PDF and a file the services cannot read with its own
// bytes. With hold, a function that masks a text (the privacy mask is on), what the mask holds back from the service
// stays out of reach of the model here too, as a command can print it back: pictures, files the services cannot read
// and PDFs without text read on this device are left out and listed in held (as the files they would have been), and
// a PDF whose text was read goes as "<name>.txt" with that text masked.
export function runFiles(chat, hold) {
  const map = new Map(), enc = new TextEncoder(), held = new Map();
  chat.messages.forEach(m => m.role === 'user' && (m.content || []).forEach(b => {
    if (!b.fileName || b.web) return;
    const name = b.fileName.split('/').pop().replace(/[^\w.\- ()]+/g, '_') || 'file', data = b.source && typeof b.source.data === 'string' ? b.source.data : '';
    if (hold && b.type === 'document') {
      const t = typeof b.localText === 'string' ? b.localText : '';
      if (t.replace(/--- page \d+ ---/g, '').trim()) map.set(name + '.txt', enc.encode(hold(t)));
      else held.set(name, data ? b64ToBytes(data) : new Uint8Array(0));
    } else if (hold && data && (b.type === 'image' || b.type === 'text')) held.set(name, b64ToBytes(data));
    else if (b.type === 'text' && data) map.set(name, b64ToBytes(data));
    else if (b.type === 'text') { const extracted = /^<file [^>]*note="text extracted/.test(b.text); map.set(extracted ? name + '.txt' : name, enc.encode(b.text.replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>\s*$/, ''))); }
    else if (data) map.set(name, b64ToBytes(data));
  }));
  const files = [...map].map(([name, bytes]) => ({ name, bytes }));
  if (hold) files.held = [...held].filter(([name]) => !map.has(name)).map(([name, bytes]) => ({ name, bytes }));
  return files;
}
export function runUi(chat, m, code, tools, wrap) {
  const key = codeHash(code), id = chat.id + ':' + key;
  const b = el('button', 'code-copy', I.play + '<span>Run</span>'); b.type = 'button'; b.title = 'Run this Python code in your browser';
  b.addEventListener('click', () => runPython(chat, m, key, code)); tools.prepend(b);
  const out = el('div', 'run-out'); out.hidden = true; wrap.appendChild(out); RUN_EL.set(id, out);
  paintRun(chat, m, key, code);
}
// For the list of block kinds that main.js gives to ui/markdown.js: a finished block of Python in a message can be run.
export const pythonBlock = {
  wants: b => b.final && !!b.ctx && /^(python|py|python3)$/i.test(b.lang || ''),
  buttons: () => [],       // runUi puts the Run button in front of the others itself
  extend: (b, frame) => runUi(b.ctx.chat, b.ctx.m, b.raw, frame.tools, frame.wrap),
};
let runRaf = 0;
function paintRun(chat, m, key, code) {
  const id = chat.id + ':' + key, box = RUN_EL.get(id); if (!box || !box.isConnected) return;
  const live = RUNS.get(id), r = m.runs && m.runs[key];
  box.textContent = ''; box.hidden = !live && !r; if (box.hidden) return;
  if (live) {
    const st = el('div', 'run-status'); st.innerHTML = '<span class="live-dot"></span>'; const t = el('span'); t.textContent = live.status; st.append(t, pbtn('Stop', () => live.stop && live.stop(), 'btn')); box.appendChild(st);
    if (live.out || live.err) { const p = el('pre'); p.textContent = (live.out + live.err).slice(-20000); box.appendChild(p); }
    return;
  }
  if (r.out && r.out.trim()) { const p = el('pre', 'run-text'); p.textContent = r.out.slice(-20000); box.appendChild(p); }
  if (r.err) { const p = el('pre', 'run-err'); p.textContent = r.err.slice(-6000); box.appendChild(p); }
  (r.imgs || []).forEach(src => { const img = el('img'); img.src = src; img.alt = 'Chart made by the code'; box.appendChild(img); });
  const row = el('div', 'run-row'), meta = el('span', 'run-meta');
  meta.textContent = `${r.err ? 'Stopped with an error' : 'Ran'} in your browser${r.ms ? `, ${(r.ms / 1000).toFixed(1)} s` : ''}`; row.appendChild(meta);
  (r.files || []).forEach(f => row.appendChild(pbtn(`⤓ ${f.name}`, () => {
    const bytes = f.b64 ? b64ToBytes(f.b64) : RUN_FILES.get(id + ':' + f.name); if (!bytes) { toast('This file was too big to keep. Run the code again.'); return; }
    const url = URL.createObjectURL(new Blob([bytes])), a = el('a'); a.href = url; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, 'code-copy')));
  row.appendChild(pbtn('Run again', () => runPython(chat, m, key, code), 'code-copy'));
  row.appendChild(pbtn(r.err ? 'Ask Sleutel to fix it' : 'Send the result to Sleutel', () => sendRun(chat, r), 'code-copy'));
  box.appendChild(row);
}
function sendRun(chat, r) {
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  if (current() !== chat) openChat(chat.id);
  const text = (r.err ? 'The code stopped with an error. Fix it and give the complete corrected code.' : 'I ran the code. Here is the result; explain what it means.')
    + (r.out && r.out.trim() ? `\n\nOutput:\n\`\`\`\n${r.out.trim().slice(-6000)}\n\`\`\`` : '') + (r.err ? `\n\nError:\n\`\`\`\n${r.err.slice(-4000)}\n\`\`\`` : '')
    + ((r.files || []).length ? `\n\nFiles made: ${r.files.map(f => f.name).join(', ')}` : '');
  (r.imgs || []).slice(0, 3).forEach((src, k) => app.pendingFiles.push({ name: `chart-${k + 1}.png`, preview: src, block: { type: 'image', fileName: `chart-${k + 1}.png`, source: { type: 'base64', media_type: 'image/png', data: src.split(',')[1] } } }));
  $('input').value = text; autosize(); submit();
}
async function runPython(chat, m, key, code) {
  const id = chat.id + ':' + key; if (RUNS.has(id)) return;
  const live = { status: 'Starting Python…', out: '', err: '' }; RUNS.set(id, live); paintRun(chat, m, key, code);
  const repaint = () => { if (!runRaf) runRaf = requestAnimationFrame(() => { runRaf = 0; paintRun(chat, m, key, code); }); };
  const t0 = Date.now();
  let w; try { w = pyWorker || (pyWorker = new Worker(URL.createObjectURL(new Blob([PY_WORKER], { type: 'text/javascript' })))); } catch (e) { RUNS.delete(id); toast('This browser cannot run Python here.'); return; }
  const res = await new Promise(resolve => {
    let timer = 0;
    const stop = why => { clearTimeout(timer); w.terminate(); pyWorker = null; resolve({ error: why }); };
    timer = setTimeout(() => stop('Stopped after 3 minutes.'), 180000);
    live.stop = () => stop('You stopped the code.');
    w.onmessage = e => { const { t, x } = e.data; if (t === 'status') live.status = x; else if (t === 'out') live.out += x; else if (t === 'err') live.err += x; else { clearTimeout(timer); resolve(t === 'done' ? x : { error: x }); } repaint(); };
    w.onerror = e => { clearTimeout(timer); pyWorker = null; resolve({ error: (e && e.message) || 'Python stopped working.' }); };
    w.postMessage({ code, files: runFiles(chat), base: PYODIDE });
  });
  let budget = 3e6;
  const files = (res.files || []).map(f => { const keep = f.bytes.length <= budget; budget -= keep ? f.bytes.length : 0; if (!keep) RUN_FILES.set(id + ':' + f.name, f.bytes); return { name: f.name, size: f.bytes.length, ...(keep ? { b64: bytesToB64(f.bytes) } : {}) }; });
  const errText = [live.err.trim(), res.error ? String(res.error).replace(/^PythonError:\s*/, '').trim() : ''].filter(Boolean).join('\n');
  const r = { out: live.out + (res.shown ? res.shown + '\n' : ''), err: res.error ? errText.slice(-6000) : '', imgs: (res.imgs || []).slice(0, 6).map(b => 'data:image/png;base64,' + b), files, ms: Date.now() - t0, at: Date.now() };
  if (!res.error && live.err.trim()) r.out += live.err;   // warnings
  RUNS.delete(id);
  m.runs = m.runs || {}; m.runs[key] = r; if (app.chats.includes(chat)) saveChats();
  paintRun(chat, m, key, code);
}
