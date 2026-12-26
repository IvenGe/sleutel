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
// As a process: node test/helpers/fake-device.js <url> <code> [name] pairs, then answers every job with "done" until stopped.
const crypto = require('crypto');

const hex = n => crypto.randomBytes(n).toString('hex');
const newKey = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
};
const sign = (key, text) => crypto.sign('sha256', Buffer.from(text, 'utf8'), { key: key.privateKey, dsaEncoding: 'der' }).toString('base64url');
const normalCode = typed => String(typed || '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
const TAINT_WORDS = { sandbox: 'the output of a sandbox', device: 'the output of another device', web: 'a web page', files: 'an attached file' };

function fakeDevice({ url, origin = new URL(url).origin, name = 'Laptop', os = 'linux', osText = 'Ubuntu 24.04', client = '0.1.0', can = ['commands'], report, fetch: get = fetch } = {}) {
  const base = url.replace(/\/+$/, '');
  const dev = { id: null, check: null, key: newKey(), run: hex(16), origin, name, jobs: [], heard: [], results: [], cancelled: [], running: false, offset: 0 };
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

module.exports = { fakeDevice, newKey, sign };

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
