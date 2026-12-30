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

module.exports = { fakeDevice, newKey, sign, png, batchOf, screenResult };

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
