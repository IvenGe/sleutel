'use strict';
// A pretend Sleutel client for the tests of paired devices: a key made when it is made, a run id, and the client
// protocol of clients/protocol/PROTOCOL.md spoken over HTTP to a running API (the stack's or one of startApi). It
// pairs with a code, polls for jobs, says it has them, answers each as the test's script says, and keeps every job
// and every answer it got. Nothing here runs a command: a job is only written down and answered.
//
//   const dev = fakeDevice({ url: api.url, name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
//   await dev.pair(code);                 // { status, body: { id, check } }; the page then confirms
//   dev.start({ answer: job => ({ status: 'done', decision: 'once', output: { text: 'hi', exit: 0, ms: 3 } }) });
//   ... dev.jobs, dev.heard ...           // what came, and every answer of the server
//   await dev.stop();
//
// answer(job, dev) gives the result to post (sync or async), or null to post nothing (a device that never answers).
// The jobs the server says to stop (a poll's cancel) are kept in dev.cancelled; onCancel(id, dev), when given to start,
// gives the result to post for one (a real client posts stopped).
// It may post states on the way: await dev.state(job.id, 'asking'). dev.restart() takes a new run id (a client that
// started again); dev.request(route, body, opts) sends any signed request (opts: run, time, nonce, key: another key).
// A request refused with nothing said (its time, for one, once a test moved the API's clock) makes the poll loop set its
// clock by the server's (dev.setClock(): GET /api/client/version), as PROTOCOL.md tells a client to.
// dev.question(job) gives the question a real client shows for a command job (clients/desktop/internal/agent/question.go
// QuestionFor): { title, lines, box, notes }, with the line that says whose it is (the chat's, or typed in Sleutel's
// terminal), where it runs, and the line about what the chat read from outside, so that a test reads what the device says.
// Screen jobs (screenshot, batch) are answered as clients/protocol/PROTOCOL.md and vectors/batch.json say, with
// dev.screen(job, { decide, answer, size, texts, gate }): decide(step, i, job) is what the device's terms say of each step
// ({ result: 'allow', via } | { result: 'ask' } | { result: 'refuse', reason }), answer the answer to its one question
// ('once', 'chat', 'no' or 'timeout'), size the [w, h] of its screenshots (1456×819, as the client fits them), texts
// what a step says back ({ 1: 'Terminal' }: the app a refused step met; cursor_position says 412, 300), gate a promise the
// question waits for. A batch with a step that asks posts its state as asking once (dev.questions keeps what each
// question covered). screenResult and batchOf are the same without the posting, for the tests of this file itself.
// Files jobs (PROTOCOL.md, Files) are answered with dev.files(job, { decide, answer, gate }) from the device's own made-up
// tree, dev.tree ({ Documents: { 'notes.md': 'text', Projects: { … }, 'photo.png': Buffer } }: a folder is an object, a
// file a string or a Buffer, and the top names are the folders the person chose), which its writes change: each path is
// decided as the clients do (outside the folders, a dot name or a file that would run never written, sizes and counts
// capped, vectors/files.json), then decide(job) is what the terms say of the job ({ result: 'allow', via } | { result:
// 'ask' } | { result: 'refuse', reason }), answer the answer to its one question. A question is kept in dev.questions with
// the device's words for each file ('Sleutel wants to read “notes.md” in Documents.'), and posted as asking.
// As a process: node test/helpers/fake-device.js <url> <code> [name] pairs, then answers every job with "done" until stopped.
const crypto = require('crypto'), zlib = require('zlib');

const hex = n => crypto.randomBytes(n).toString('hex');
const newKey = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
};
const sign = (key, text) => crypto.sign('sha256', Buffer.from(text, 'utf8'), { key: key.privateKey, dsaEncoding: 'der' }).toString('base64url');
const normalCode = typed => String(typed || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
const TAINT_WORDS = { sandbox: 'the output of a sandbox', device: 'the output of another device', web: 'a web page', files: 'an attached file' };

// A picture of w×h pixels in one colour, as a PNG in base64: a screenshot of the pretend device. Made once per size.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'ascii'), data]); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const PNGS = new Map();
function png(w, h, rgb = [40, 90, 160]) {
  const key = [w, h, ...rgb].join(',');
  if (PNGS.has(key)) return PNGS.get(key);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const out = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  PNGS.set(key, out);
  return out;
}
// A picture that does not compress, as large as a busy screenshot: random bytes on every few rows (every), the other rows
// one colour. Made once per size and spacing.
function noisyPng(w, h, every = 3) {
  const key = ['noise', w, h, every].join(',');
  if (PNGS.has(key)) return PNGS.get(key);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const rows = Array.from({ length: h }, (_, y) => { const row = Buffer.alloc(1 + w * 3); if (y % every === 0) crypto.randomFillSync(row, 1); else row.fill(200, 1); return row; });
  const out = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  PNGS.set(key, out);
  return out;
}
// A JPEG of w×h as its frame header says, filled with comments to about bytes, in base64: its size and its header are
// those of a client's picture, its pixels are none a browser draws (a test that uses it counts what goes where). before:
// the comments come before the frame header, as far into the file as they reach.
function jpeg(w, h, bytes, { before = false } = {}) {
  const seg = (marker, body) => { const len = Buffer.alloc(2); len.writeUInt16BE(body.length + 2); return Buffer.concat([Buffer.from([0xff, marker]), len, body]); };
  const sof = seg(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
  const fill = [];
  for (let left = Math.max(0, bytes - 40); left > 0; left -= 65537) fill.push(seg(0xfe, Buffer.alloc(Math.min(65533, Math.max(1, left - 4)), 0x20)));
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...(before ? [...fill, sof] : [sof, ...fill]), Buffer.from([0xff, 0xd9])]).toString('base64');
}
// How a batch goes (vectors/batch.json): the steps decide allows run; at the first step that asks, one question covers
// it and every later step that asks; a No (or no answer) ends the batch there; a refused step stops it. A step refused
// before the first that asks stops the batch before any question. Gives { question: [step indexes], steps: ['done' |
// 'denied' | 'timeout' | 'refused:<reason>' | 'not-done'] }.
function batchOf(decisions, answer) {
  const firstAsk = decisions.findIndex(d => d.result === 'ask'), firstRefuse = decisions.findIndex(d => d.result === 'refuse');
  const asked = firstAsk >= 0 && (firstRefuse < 0 || firstAsk < firstRefuse);
  const question = asked ? decisions.flatMap((d, i) => d.result === 'ask' ? [i] : []) : [];
  const steps = []; let ended = false;
  for (const d of decisions) {
    if (ended) { steps.push('not-done'); continue; }
    if (d.result === 'refuse') { steps.push('refused:' + d.reason); ended = true; continue; }
    if (d.result === 'ask' && !['once', 'chat'].includes(answer)) { steps.push(answer === 'timeout' ? 'timeout' : 'denied'); ended = true; continue; }
    steps.push('done');
  }
  return { question, steps };
}
// The steps of a screen job: a screenshot job is one step of its own. A step of a batch names its action in do.
const stepsOf = job => job.act.do === 'screenshot' ? [{ do: 'screenshot' }] : Array.isArray(job.act.steps) ? job.act.steps : [];
// The result a client posts for a screen job (PROTOCOL.md, A result): a screenshot job brings its image; a batch its
// steps up to the one that ended it (the later ones are not done, and not posted), each screenshot or zoom with its
// image; the status is done when every step was, else that of the step that ended it.
function screenResult(job, { decide = () => ({ result: 'allow', via: 'standing' }), answer = 'once', size = [1456, 819], texts = {} } = {}) {
  const steps = stepsOf(job), decisions = steps.map((s, i) => decide(s, i, job)), { question, steps: went } = batchOf(decisions, answer);
  const image = () => ({ type: 'image/png', data: png(size[0], size[1]), w: size[0], h: size[1] });
  const decision = question.length ? (['once', 'chat'].includes(answer) ? answer : null) : (decisions.find(d => d.result === 'allow') || {}).via || null;
  if (job.act.do === 'screenshot') {
    const [how] = went;
    if (how === 'done') return { status: 'done', decision, image: image() };
    const [status, reason] = how.split(':');
    return { status, decision: null, ...(reason ? { reason } : {}) };
  }
  const out = [];
  went.forEach((how, i) => {
    if (how === 'not-done') return;
    const [status, reason] = how.split(':'), s = steps[i], text = texts[i] || (status === 'done' && s.do === 'cursor_position' ? '412, 300' : undefined);
    out.push({ status, ...(reason ? { reason } : {}), ...(text ? { text } : {}), ...(status === 'done' && ['screenshot', 'zoom'].includes(s.do) ? { image: image() } : {}) });
  });
  const end = out.find(x => x.status !== 'done');
  return { status: end ? end.status : 'done', decision: end && end.status !== 'refused' ? null : decision, ...(end && end.reason ? { reason: end.reason } : {}), steps: out };
}

/* ---- Files: a made-up tree, decided as PROTOCOL.md (Files) says ---- */
const DENY = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'clients', 'protocol', 'files-deny.json'), 'utf8'));
const FILE_TEXT_MAX = 2 * 1024 * 1024, ENTRIES_MAX = 500;
const fold = t => t.toLowerCase();
// The parts of a path within its folder, or why it is refused (as vectors/files.json paths say it).
function partsOf(p) {
  if (typeof p !== 'string') return { reason: 'bad-path' };
  if (/^[/\\~]/.test(p) || /^[A-Za-z]:/.test(p)) return { reason: 'not-in-folders' };
  if (/[\u0000-\u001f\u007f-\u009f]/.test(p)) return { reason: 'bad-path' };
  const parts = p.split(/[/\\]/).filter(x => x && x !== '.');
  return parts.includes('..') ? { reason: 'not-in-folders' } : { parts };
}
// The rule of files-deny.json a write to these parts meets on this OS, or null.
function denied(parts, os) {
  for (const r of DENY.rules) {
    if (!r.os.includes(os)) continue;
    const at = r.parts === 'last' ? parts.slice(-1) : parts;
    if (r.kind === 'start' && at.some(x => r.starts.some(s => fold(x).startsWith(s)))) return r;
    if (r.kind === 'name' && at.some(x => r.names.includes(fold(x)))) return r;
    if (r.kind === 'ext' && at.some(x => r.exts.some(e => fold(x).endsWith(e)))) return r;
  }
  return null;
}
const isFolder = v => v && typeof v === 'object' && !Buffer.isBuffer(v);
const bytesOf = v => (Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8'));
const sizeText = n => (n < 1000 ? (n === 1 ? '1 byte' : `${n} bytes`) : Math.round(n / 1000) < 1000 ? `${Math.round(n / 1000)} KB` : `${(Math.floor(n / 1e5 + 0.5) / 10).toFixed(1)} MB`);      // vectors/files.json sizes, a half up as the clients round it
const place = (folder, parts) => [folder, ...parts].join(' › ');
// What the device asks for one file, in its words (PROTOCOL.md, Files: The question).
function fileWords(it, size) {
  const { parts = [] } = partsOf(it.path), name = parts[parts.length - 1] || it.folder, where = place(it.folder, parts.slice(0, -1));
  if (it.op === 'list') return `Sleutel wants to list the folder ${place(it.folder, parts)}.`;
  if (it.op === 'write') return `Sleutel wants to write “${name}” (${sizeText(size)}) in ${where}.`;
  return it.for === 'download' ? `Sleutel wants to send “${name}” (${sizeText(size)}) in ${where} to your browser.` : `Sleutel wants to read “${name}” in ${where}.`;
}
// One file of a job, before the question: refused by its path (and its target), or null.
function fileCheck(tree, it, os) {
  const root = tree[it.folder], p = partsOf(it.path);
  if (!isFolder(root) || p.reason === 'not-in-folders') return { reason: 'not-in-folders' };
  if (p.reason) return { reason: p.reason };
  if (it.op === 'write') {
    const rule = denied(p.parts, os);
    if (rule) return { reason: 'never-written', words: rule.why };
    if (!p.parts.length) return { reason: 'not-a-file' };
    const size = it.text !== undefined ? Buffer.byteLength(it.text) : Buffer.from(it.attachment.data, 'base64').length;
    if (size > FILE_TEXT_MAX) return { reason: 'too-large' };
    return null;
  }
  let at = root;
  // Not there: refused without words, as the Go and Kotlin clients send it.
  for (const part of p.parts) { if (!isFolder(at) || !Object.hasOwn(at, part)) return { status: 'failed', reason: 'not-found' }; at = at[part]; }
  if (it.op === 'list' && !isFolder(at)) return { reason: 'not-a-folder' };
  if (it.op === 'read' && isFolder(at)) return { reason: 'not-a-file' };
  // A download brings only a file of Sleutel out, or one that is no text (PROTOCOL.md, Files: read).
  if (it.for === 'download' && !(p.parts.length > 1 && p.parts[0] === 'Sleutel out') && textOf(bytesOf(at)) !== null) return { reason: 'not-in-folders', words: DOWNLOAD_WORDS };
  return null;
}
const DOWNLOAD_WORDS = 'Sleutel sends to your browser only the files in “Sleutel out” and files that are not text.';
// The text of a file's bytes when it is UTF-8 without a null byte, else null.
const textOf = bytes => (bytes.includes(0) ? null : (() => { try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; } })());
// One file of a job that was allowed: done as the clients do it, the tree changed by a write.
function fileDo(tree, it) {
  const { parts } = partsOf(it.path), base = { op: it.op, folder: it.folder, path: it.path };
  if (it.op === 'write') {
    let at = tree[it.folder];
    for (const part of parts.slice(0, -1)) { if (!isFolder(at[part])) at[part] = {}; at = at[part]; }
    const name = parts[parts.length - 1], bytes = it.text !== undefined ? Buffer.from(it.text, 'utf8') : Buffer.from(it.attachment.data, 'base64');
    if (isFolder(at[name])) return { status: 'refused', reason: 'not-a-file', ...base };
    const replaced = Object.hasOwn(at, name);
    at[name] = it.text !== undefined ? it.text : bytes;
    return { status: 'done', ...base, size: bytes.length, replaced };
  }
  let at = tree[it.folder];
  for (const part of parts) at = at[part];
  if (it.op === 'list') {
    const names = Object.keys(at).sort((a, b) => (isFolder(at[b]) - isFolder(at[a])) || (a < b ? -1 : a > b ? 1 : 0));
    const entries = names.slice(0, ENTRIES_MAX).map(n => ({ name: n, kind: isFolder(at[n]) ? 'folder' : 'file', size: isFolder(at[n]) ? 0 : bytesOf(at[n]).length, modified: 1766650000000 }));
    return { status: 'done', ...base, entries, more: Math.max(0, names.length - ENTRIES_MAX), skipped: 0 };
  }
  const bytes = bytesOf(at), text = textOf(bytes);
  const out = { status: 'done', ...base, size: bytes.length, modified: 1766650000000 };
  if (it.for === 'download') return bytes.length > FILE_TEXT_MAX ? { ...out, left: bytes.length } : { ...out, data: bytes.toString('base64'), left: 0 };
  if (typeof text === 'string') { const cut = Buffer.from(text).subarray(0, FILE_TEXT_MAX).toString('utf8').replace(/\uFFFD$/, ''); return { ...out, text: cut, left: bytes.length - Buffer.byteLength(cut) }; }
  return bytes.length > FILE_TEXT_MAX ? { ...out, binary: true, left: bytes.length } : { ...out, data: bytes.toString('base64'), binary: true, left: 0 };
}

function fakeDevice({ url, origin = new URL(url).origin, name = 'Laptop', os = 'linux', osText = 'Ubuntu 24.04', client = '0.1.0', can = ['commands'], report, fetch: get = fetch } = {}) {
  const base = url.replace(/\/+$/, '');
  const dev = { id: null, check: null, key: newKey(), run: hex(16), origin, name, jobs: [], heard: [], results: [], cancelled: [], questions: [], running: false, offset: 0 };
  dev.report = report || { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can };
  let loop = null, stopping = null;
  // A signed request (PROTOCOL.md, Signed requests). Gives { status, json }.
  dev.request = async (route, body = {}, o = {}) => {
    const text = JSON.stringify(body), path = '/api/client/' + route, time = String(o.time ?? Date.now() + dev.offset), nonce = o.nonce ?? hex(16), run = o.run ?? dev.run;
    const signed = ['SLEUTEL-CLIENT-2', dev.origin, dev.id, 'POST', path, time, nonce, run, crypto.createHash('sha256').update(text).digest('hex')].join('\n');
    const res = await get(base + path, { method: 'POST', body: text, signal: o.signal, headers: { 'content-type': 'application/json', 'x-sleutel': '1', 'user-agent': `sleutel-client/${client} (fake)`,
      'x-sleutel-device': dev.id, 'x-sleutel-time': time, 'x-sleutel-nonce': nonce, 'x-sleutel-run': run, 'x-sleutel-sig': sign(o.key || dev.key, signed) } });
    const t = await res.text(); let json; try { json = JSON.parse(t); } catch { json = undefined; }
    return { status: res.status, json };
  };
  dev.pair = async code => {
    const c = normalCode(code), proof = sign(dev.key, ['SLEUTEL-PAIR-2', dev.origin, c, dev.key.pub].join('\n'));
    const res = await get(base + '/api/client/pair', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' },
      body: JSON.stringify({ code, key: dev.key.pub, name, os, osText, kind: os === 'android' ? 'phone' : 'computer', client, can, proof }) });
    const json = await res.json().catch(() => undefined);
    if (res.status === 200) { dev.id = json.id; dev.check = json.check; dev.offset = json.now - Date.now(); }
    return { status: res.status, body: json };
  };
  dev.state = (job, state, step) => dev.request('state', { job, state, ...(step !== undefined ? { step } : {}) });
  dev.setClock = async () => {
    try { const j = await (await get(base + '/api/client/version')).json(); if (typeof j.now === 'number') dev.offset = j.now - Date.now(); } catch {}
  };
  dev.restart = () => { dev.run = hex(16); return dev.run; };
  dev.question = job => {
    const first = job.from === 'terminal' ? 'Sleutel says this was typed in its terminal, not by the AI.'
      : `For the chat “${job.chat.title}”, from ${new URL(dev.origin).host}. What it prints goes to ${job.to || 'the AI of the chat'}.`;
    const tainted = (job.tainted || []).filter(t => TAINT_WORDS[t]).map(t => TAINT_WORDS[t]);
    return { title: 'Sleutel asks to run a command', lines: [first, `${dev.report.shell}, in ${dev.report.workdir}:`], box: job.act.command,
      notes: tainted.length ? [`This chat has read text from outside this computer (${tainted.join(', ')}). Such text can carry instructions that are not yours.`] : [] };
  };
  // A screen job answered as the protocol says (see the top of this file), with its one question posted as asking.
  dev.screen = async (job, opts = {}) => {
    const steps = stepsOf(job), decisions = steps.map((s, i) => (opts.decide || (() => ({ result: 'allow', via: 'standing' })))(s, i, job));
    const { question } = batchOf(decisions, opts.answer || 'once');
    if (question.length) { dev.questions.push({ job: job.id, steps: question }); await dev.state(job.id, 'asking'); if (opts.gate) await opts.gate; }
    return screenResult(job, { ...opts, decide: (s, i) => decisions[i] });
  };
  // A files job answered as the clients answer it (see the top of this file): each file refused by its path first, the
  // others asked in one question when the terms say ask, then done in turn on dev.tree.
  dev.tree = { Documents: {} };
  dev.files = async (job, { decide = () => ({ result: 'allow', via: 'standing' }), answer = 'once', gate } = {}) => {
    const items = job.act.items || [job.act], d = decide(job);
    if (d.result === 'refuse') return { status: 'refused', decision: null, reason: d.reason };
    const checked = items.map(it => fileCheck(dev.tree, it, os)), open = items.filter((it, i) => !checked[i]);
    let decision = d.via || null;
    if (d.result === 'ask' && open.length) {
      const size = it => (it.op === 'write' ? (it.text !== undefined ? Buffer.byteLength(it.text) : Buffer.from(it.attachment.data, 'base64').length)
        : it.op === 'read' ? (() => { let at = dev.tree[it.folder]; for (const x of partsOf(it.path).parts) at = at[x]; return bytesOf(at).length; })() : 0);
      dev.questions.push({ job: job.id, files: open.map(it => fileWords(it, size(it))), chat: job.chat.title, to: job.to, tainted: job.tainted });
      await dev.state(job.id, 'asking');
      if (gate) await gate;
      if (!['once', 'chat'].includes(answer)) return { status: answer === 'timeout' ? 'timeout' : 'denied', decision: null };
      decision = answer;
    }
    const files = items.map((it, i) => (checked[i] ? { status: 'refused', ...checked[i], op: it.op, folder: it.folder, path: it.path } : fileDo(dev.tree, it)));
    const first = files.find(f => f.status === 'done') ? null : files[0];
    return { status: first ? first.status : 'done', decision: first ? null : decision, ...(first && first.reason ? { reason: first.reason } : {}), files };
  };
  // The poll loop: each answer's jobs are acked in the next poll, and answered one by one as answer() says.
  dev.start = ({ answer = () => ({ status: 'done', decision: 'once', output: { text: '', exit: 0, ms: 1 } }), onCancel = null } = {}) => {
    if (loop) return loop;
    dev.running = true;
    const ctl = new AbortController();
    stopping = ctl;
    loop = (async () => {
      let acked = [];
      while (dev.running) {
        let r;
        try { r = await dev.request('poll', { report: dev.report, acked }, { signal: ctl.signal }); } catch { if (!dev.running) break; await new Promise(x => setTimeout(x, 100)); continue; }
        dev.heard.push(r);
        if (r.status !== 200) {
          if (r.json && ['revoked', 'cloned', 'cancelled', 'expired'].includes(r.json.error)) break;
          if (r.status === 401) await dev.setClock();
          await new Promise(x => setTimeout(x, 100)); continue;
        }
        if (typeof r.json.now === 'number') dev.offset = r.json.now - Date.now();
        acked = (r.json.jobs || []).map(j => j.id);
        for (const id of r.json.cancel || []) {
          if (dev.cancelled.includes(id)) continue;
          dev.cancelled.push(id);
          if (onCancel) Promise.resolve(onCancel(id, dev)).then(result => result && dev.running && dev.request('result', { job: id, ...result }).then(x => dev.results.push(x))).catch(() => {});
        }
        for (const job of r.json.jobs || []) {
          if (dev.jobs.some(j => j.id === job.id)) continue;      // a job seen before is not run again
          dev.jobs.push(job);
          Promise.resolve(answer(job, dev)).then(result => {
            if (!result || !dev.running) return;
            return dev.request('result', { job: job.id, ...result }).then(x => dev.results.push(x));
          }).catch(() => {});
        }
      }
      dev.running = false;
    })();
    return loop;
  };
  dev.stop = async () => { dev.running = false; if (stopping) stopping.abort(); if (loop) await loop; loop = null; };
  return dev;
}

module.exports = { fakeDevice, newKey, sign, png, noisyPng, jpeg, batchOf, screenResult, sizeText };

if (require.main === module) {
  const [url, code, name = 'Laptop'] = process.argv.slice(2);
  const dev = fakeDevice({ url, name });
  dev.pair(code).then(r => {
    console.log(JSON.stringify(r));
    if (r.status !== 200) process.exit(1);
    dev.start();
    process.on('SIGTERM', () => dev.stop().then(() => process.exit(0)));
  });
}
