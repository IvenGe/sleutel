'use strict';
// The Docker Engine API over its unix socket: one request and its answer, and running a program in a container
// with its output. This is the only part that speaks to Docker; it knows nothing about sandboxes, users or limits.
const http = require('http');
const net = require('net');

// A thing that is not there (404) counts as "nothing": for .catch(gone).
const gone = e => { if (e.status !== 404) throw e; return null; };
// Docker's log stream without a terminal: frames of [stream, 0, 0, 0, length in 4 bytes] and then the text.
function unframe(buf) {
  const out = [];
  for (let i = 0; i + 8 <= buf.length;) { const n = buf.readUInt32BE(i + 4); out.push(buf.subarray(i + 8, i + 8 + n)); i += 8 + n; }
  return Buffer.concat(out).toString('utf8');
}

// How long a request may go without a byte from Docker, in words: 'Docker did not answer within 60 seconds'. Its
// status is also its code, the way the runner's own refusals (util.js fail) carry theirs: the runner then answers it as
// a 504 (http.js), which the page keeps as a request that got no answer (a stop is sent again), and a part that asks
// Docker once more after a failure it does not know (boxes.js ensure) does not wait for a Docker that is stuck twice.
const lateFor = ms => { const s = ms / 1000; return Object.assign(new Error(`Docker did not answer within ${s} second${s === 1 ? '' : 's'}`), { status: 504, code: 504 }); };
// The longest a timer of Node holds (about 24.8 days); a longer one would fire at once, with a warning.
const TIMER_MAX = 2 ** 31 - 1;

// SOCK is the path of Docker's socket. DOCKER_MS: how long a request may go without a byte from Docker before it
// ends with an error of status 504 (config.js, DOCKER_TIMEOUT_S): a Docker that is busy or stuck takes a request and
// never answers, and nothing of the runner may wait for it for good. Returns { docker, exec }.
function createDocker({ SOCK, DOCKER_MS = 60000 }) {
  // ms: how long this request may go without a byte from Docker.
  function call(method, fullPath, body, raw, ms = DOCKER_MS) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const req = http.request({ socketPath: SOCK, method, path: fullPath, headers: { host: 'docker', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, res => {
        const chunks = []; res.on('data', c => chunks.push(c));
        // Docker broke off its answer (it restarted or crashed while it wrote): nothing more comes on that connection, so
        // the time limit cannot end the call; the break does, at once.
        res.on('error', e => reject(Object.assign(new Error(`Docker broke off its answer to ${method} ${fullPath.replace(/\?.*/, '')}: ${e.message}`), { status: 502 })));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode >= 400) return reject(Object.assign(new Error(`docker ${method} ${fullPath.replace(/\?.*/, '')}: ${res.statusCode} ${buf.toString().slice(0, 300)}`), { status: res.statusCode }));
          if (raw) return resolve(buf);
          try { resolve(buf.length ? JSON.parse(buf) : {}); } catch { resolve({}); }
        });
      });
      req.setTimeout(Math.min(ms, TIMER_MAX), () => req.destroy(lateFor(ms)));
      req.on('error', reject); if (data) req.write(data); req.end();
    });
  }
  // Speak the API version of the Docker that is installed: newer ones refuse old versions.
  let ver = null;
  function version() {
    if (!ver) ver = call('GET', '/version').then(v => '/v' + (/^\d+\.\d+$/.test(v.ApiVersion || '') ? v.ApiVersion : '1.41'), e => { ver = null; throw e; });
    return ver;
  }
  // One request: the answer as an object (or as bytes with raw), or an error that carries Docker's status (504 when
  // Docker did not answer in time). opts.ms: a time of its own for a call that is slow by nature (the /commit of an
  // image, /system/df), instead of DOCKER_MS.
  const docker = async (method, p, body, raw, opts = {}) => call(method, (await version()) + p, body, raw, opts.ms);

  // Attaches to a started exec and returns { stdout, stderr } (Buffers). stdin (Buffer) is written and closed.
  // sink: a stream that takes stdout as it comes instead of keeping it (a file on its way to the one who asked), at
  // the pace of that stream; the answer then says how many bytes went there (sent). What writes into a sink must
  // not leave anything running that keeps the output open: the end of the output is the end.
  function execStream(v, id, stdin, limit, timeoutMs, sink) {
    return new Promise((resolve, reject) => {
      const s = net.connect({ path: SOCK, allowHalfOpen: true });
      const body = JSON.stringify({ Detach: false, Tty: false });
      let head = Buffer.alloc(0), headDone = false, rest = Buffer.alloc(0), done = false, poll = null, late = false, sent = 0, waiting = false;
      const out = [[], []], size = [0, 0]; let cut = false;
      const finish = () => {
        if (done) return; done = true; clearTimeout(timer); clearInterval(poll); s.destroy(); if (sink) sink.off('close', finish);
        resolve({ stdout: Buffer.concat(out[0]), stderr: Buffer.concat(out[1]), cut, late, ...(sink ? { sent } : {}) });
      };
      const timer = setTimeout(() => { late = true; finish(); }, timeoutMs);
      if (sink) sink.on('close', finish);                               // the one who asked has gone: nobody reads on
      s.on('connect', () => {
        s.write(`POST ${v}/exec/${id}/start HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      });
      const toSink = part => {
        sent += part.length;
        if (!sink.write(part) && !waiting) { waiting = true; s.pause(); sink.once('drain', () => { waiting = false; s.resume(); }); }
      };
      const frames = () => {
        while (rest.length >= 8) {
          const n = rest.readUInt32BE(4); if (rest.length < 8 + n) break;
          const k = rest[0] === 2 ? 1 : 0, part = rest.subarray(8, 8 + n);
          if (k === 0 && sink) toSink(part);
          else if (size[k] < limit) { const take = part.subarray(0, limit - size[k]); out[k].push(Buffer.from(take)); size[k] += take.length; if (take.length < part.length) cut = true; } else cut = true;
          rest = rest.subarray(8 + n);
        }
      };
      s.on('data', d => {
        if (!headDone) {
          head = Buffer.concat([head, d]); const i = head.indexOf('\r\n\r\n'); if (i < 0) return;
          const status = +(/^HTTP\/1\.1 (\d+)/.exec(head.toString('latin1')) || [])[1];
          if (status >= 400) { done = true; clearTimeout(timer); s.destroy(); return reject(new Error('exec start failed ' + status + ' ' + head.toString().slice(0, 200))); }
          headDone = true; rest = head.subarray(i + 4);
          if (stdin && stdin.length) s.write(stdin); s.end();   // EOF for the command's stdin
          // A background process that keeps the output open would hold this stream open long after the command
          // itself has ended, so also watch the command. Not with a sink: what the command wrote may still be on
          // its way when it ends, waiting for the sink.
          if (!sink) poll = setInterval(() => { call('GET', `${v}/exec/${id}/json`).then(i => { if (i.Running === false && i.Pid) setTimeout(finish, 300); }).catch(() => {}); }, 1000);
          frames(); return;
        }
        rest = Buffer.concat([rest, d]); frames();
      });
      s.on('end', finish); s.on('close', finish); s.on('error', e => { if (!done) { done = true; clearTimeout(timer); clearInterval(poll); reject(e); } });
    });
  }
  // Runs a program in a container. what: the program as Docker wants it (Cmd, User, WorkingDir, Env). Returns
  // { stdout, stderr (Buffers, at most limit bytes each), cut, late (it took longer than timeoutMs), exit }.
  // With detach it only starts the program and does not wait for it. With stdout (a stream) its output goes
  // there as it comes, and the answer says how much did (sent); see execStream. Making the program and asking how it
  // ended wait for Docker no longer than the program may take (at most DOCKER_MS): a program Docker never made fails
  // with status 504 and never ran; one whose end Docker does not tell keeps its output and has no exit code.
  async function exec(id, what, { stdin, timeoutMs = 120000, limit = Infinity, detach, stdout } = {}) {
    const v = await version(), ms = { ms: Math.min(timeoutMs, DOCKER_MS) };
    const e = await docker('POST', `/containers/${id}/exec`, { AttachStdin: !!stdin && !detach, AttachStdout: !detach, AttachStderr: !detach, Tty: false, ...what }, false, ms);
    if (detach) { await docker('POST', `/exec/${e.Id}/start`, { Detach: true, Tty: false }, false, ms); return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exit: 0 }; }
    const r = await execStream(v, e.Id, stdin, limit, timeoutMs, stdout);
    const info = await docker('GET', `/exec/${e.Id}/json`, undefined, false, ms).catch(() => ({}));
    return { ...r, exit: info.ExitCode };
  }
  return { docker, exec };
}

module.exports = Object.assign(createDocker, { gone, unframe });
