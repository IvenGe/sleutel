'use strict';
// Stand-ins that the unit tests share: a clock that only moves when it is told to, a Docker that only exists in
// memory, a sandbox whose programs answer what they are told, and a folder that is gone when the test is over.
// Nothing here talks to a real Docker or waits for real time.
const fs = require('fs');
const os = require('os');
const path = require('path');

// clock() gives the time; clock.tick(ms) moves it on; clock.set(ms) puts it somewhere else.
function fakeClock(start = Date.UTC(2026, 0, 15, 12, 0, 0)) {
  let t = start;
  return Object.assign(() => t, { tick: ms => (t += ms), set: ms => (t = ms) });
}
// sleep(ms) that does not wait: it moves the clock on and remembers how long it was asked to wait (sleep.waits).
function fakeSleep(clock) {
  const sleep = async ms => { sleep.waits.push(ms); clock.tick(ms); };
  return Object.assign(sleep, { waits: [] });
}
// sleep(ms) that never ends, for a wait that is only there in case something else hangs. It remembers the waits too.
function endlessSleep() {
  const sleep = ms => { sleep.waits.push(ms); return new Promise(() => {}); };
  return Object.assign(sleep, { waits: [] });
}
// Lets everything that is waiting for an answer of a fake go on, also what nobody waits for.
const settle = async (turns = 3) => { for (let i = 0; i < turns; i++) await new Promise(r => setImmediate(r)); };
// A log that only remembers its lines.
function fakeLog() { const log = (...a) => { log.lines.push(a.join(' ')); }; return Object.assign(log, { lines: [] }); }
// A folder of its own for one test, removed when the test is over.
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-runner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The error of the real client when Docker refuses a request: it carries Docker's status.
const dockerError = (status, text = 'refused') => Object.assign(new Error(`docker: ${status} ${text}`), { status });

// A Docker that only exists in memory, called like the real client: docker(method, path, body, raw).
// It writes down every request and answers from the containers, volumes and images it was told about; a request
// changes those the way Docker would. A request it knows nothing about is an error, so that a test notices.
//   docker.box(name, { labels, running, created, startedAt, image, exit, stats, logs, mounts })   a container that is there;
//       mounts: its volumes, as Docker tells them ({ Type: 'volume', Name, Destination })
//   docker.volume(name, labels, { createdAt, size })          a volume of a workspace that is there; size: what Docker
//       says it holds, in bytes (GET /system/df), or none when it cannot tell
//   docker.tmpVolume(name, { createdAt, dangling })     a volume for temporary files, as Docker makes one with a sandbox
//   docker.image(id, { tags, labels, created, ...what Docker tells about it })            an image that is there
//   docker.answer(method, path, what, times)   what to answer to one kind of request, before anything else is
//       looked at. path: the path without its question mark part, or a pattern for the whole path. what: the
//       answer, an Error to refuse with, or a function of the request that gives the answer. times: how often.
//   docker.calls     every request: { method, path, query, body }
//   docker.asked()   the same as short lines, "POST /containers/create"; docker.forget() empties both
//   docker.memTotal  the memory of the server, in bytes
function fakeDocker({ clock = () => 0 } = {}) {
  const containers = new Map(), volumes = new Map(), images = new Map(), told = [];
  let n = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + (++n) * 1000).toISOString();
  const labelsMatch = (labels, wanted) => (wanted || []).every(w => { const i = w.indexOf('='); return i < 0 ? w in (labels || {}) : (labels || {})[w.slice(0, i)] === w.slice(i + 1); });
  const findImage = ref => images.get(ref) || [...images.values()].find(im => im.RepoTags.includes(ref) || im.RepoTags.includes(ref + ':latest'));
  const frame = text => { const b = Buffer.from(text), h = Buffer.alloc(8); h[0] = 1; h.writeUInt32BE(b.length, 4); return Buffer.concat([h, b]); };

  function answerFromMemory(m, p, q, body) {
    let x;
    if (m === 'GET' && p === '/info') return { MemTotal: docker.memTotal };
    if (m === 'GET' && p === '/containers/json') {
      const f = q.filters ? JSON.parse(q.filters) : {};
      return [...containers.values()].filter(c => labelsMatch(c.Labels, f.label) && (!f.name || f.name.some(s => c.name.includes(s))))
        .map(c => ({ Id: c.Id, Names: ['/' + c.name], Labels: c.Labels, State: c.running ? 'running' : 'exited', Created: c.Created, ImageID: c.ImageID }));
    }
    if (m === 'POST' && p === '/containers/create') {
      if (containers.has(q.name)) throw dockerError(409, `the container name "/${q.name}" is already in use`);
      const im = findImage(body.Image);
      const mounts = ((body.HostConfig || {}).Mounts || []).map(mt => ({ Type: mt.Type, Name: mt.Source || 'anonymous-' + (++n), Destination: mt.Target }));
      containers.set(q.name, { Id: 'id-of-' + q.name, name: q.name, Labels: body.Labels || {}, running: false, StartedAt: '', Created: Math.floor(clock() / 1000), ImageID: im ? im.Id : body.Image, ExitCode: 0, config: body, mounts });
      return { Id: 'id-of-' + q.name };
    }
    if ((x = /^\/containers\/([^/]+)(\/[a-z]+)?$/.exec(p))) {
      const c = containers.get(x[1]) || [...containers.values()].find(o => o.Id === x[1]), what = x[2] || '';
      if (!c) throw dockerError(404, `No such container: ${x[1]}`);
      if (m === 'GET' && what === '/json') return { Id: c.Id, Name: '/' + c.name, Config: { Labels: c.Labels }, State: { Running: c.running, StartedAt: c.StartedAt, ExitCode: c.ExitCode }, Mounts: c.mounts || [] };
      if (m === 'GET' && what === '/stats') return c.stats || {};
      if (m === 'GET' && what === '/logs') return c.logs ? frame(c.logs) : Buffer.alloc(0);
      if (m === 'POST' && (what === '/start' || what === '/restart')) { c.running = true; c.StartedAt = stamp(); return {}; }
      if (m === 'POST' && what === '/kill') { if (!c.running) throw dockerError(409, 'is not running'); c.running = false; c.ExitCode = 137; return {}; }
      if (m === 'POST' && what === '/wait') return { StatusCode: c.ExitCode };
      if (m === 'DELETE' && what === '') { containers.delete(c.name); return {}; }
    }
    if (m === 'GET' && p === '/volumes') {
      const f = q.filters ? JSON.parse(q.filters) : {};
      return { Volumes: [...volumes.values()].filter(v => labelsMatch(v.Labels, f.label) && (!f.dangling || v.dangling)).map(({ dangling, size, ...v }) => v) };
    }
    if (m === 'GET' && p === '/system/df') return { Volumes: [...volumes.values()].map(v => ({ Name: v.Name, Labels: v.Labels, UsageData: { Size: v.size == null ? -1 : v.size, RefCount: 1 } })) };
    if (m === 'POST' && p === '/volumes/create') {
      if (!volumes.has(body.Name)) volumes.set(body.Name, { Name: body.Name, Labels: body.Labels || {}, CreatedAt: stamp() });
      return volumes.get(body.Name);
    }
    if ((x = /^\/volumes\/([^/]+)$/.exec(p))) {
      const v = volumes.get(x[1]); if (!v) throw dockerError(404, `No such volume: ${x[1]}`);
      if (m === 'GET') { const { dangling, size, ...rest } = v; return rest; }
      if (m === 'DELETE') { volumes.delete(x[1]); return {}; }
    }
    if (m === 'GET' && p === '/images/json') {
      const f = q.filters ? JSON.parse(q.filters) : {};
      return [...images.values()].filter(im => labelsMatch(im.Labels, f.label)).map(im => ({ Id: im.Id, RepoTags: im.RepoTags, Labels: im.Labels, Created: im.Created }));
    }
    if (m === 'GET' && (x = /^\/images\/(.+)\/json$/.exec(p))) { const im = findImage(decodeURIComponent(x[1])); if (!im) throw dockerError(404, `No such image: ${x[1]}`); return im; }
    if (m === 'DELETE' && (x = /^\/images\/(.+)$/.exec(p))) {
      const im = findImage(x[1]); if (!im) throw dockerError(404, `No such image: ${x[1]}`);
      if ([...containers.values()].some(c => c.ImageID === im.Id)) throw dockerError(409, 'the image is being used by a container');
      images.delete(im.Id); return [{ Deleted: im.Id }];
    }
    if (m === 'POST' && p === '/commit') {
      if (!containers.has(q.container)) throw dockerError(404, `No such container: ${q.container}`);
      const labels = {}; for (const ch of q.changes || []) { const l = /^LABEL ([^=]+)=(.*)$/.exec(ch); if (l) labels[l[1]] = l[2]; }
      return { Id: docker.image('sha256:made-' + q.tag, { tags: [`${q.repo}:${q.tag}`], labels, created: Math.floor(clock() / 1000) }).Id };
    }
    throw new Error(`the fake Docker was not told what to answer to ${m} ${p}`);
  }
  async function docker(method, fullPath, body, raw) {
    const i = fullPath.indexOf('?'), p = i < 0 ? fullPath : fullPath.slice(0, i), params = new URLSearchParams(i < 0 ? '' : fullPath.slice(i + 1));
    const query = Object.fromEntries(params); if (params.has('changes')) query.changes = params.getAll('changes');
    const call = { method, path: p, query, body, ...(raw ? { raw: true } : {}) };
    docker.calls.push(call);
    const rule = told.find(r => r.times > 0 && r.method === method && (typeof r.path === 'string' ? r.path === p : r.path.test(fullPath)));
    if (!rule) return answerFromMemory(method, p, query, body);
    rule.times--;
    const what = typeof rule.what === 'function' ? await rule.what(call) : rule.what;
    if (what instanceof Error) throw what;
    return what;
  }
  return Object.assign(docker, {
    calls: [], containers, volumes, images, memTotal: 16000 * 1048576,
    asked: () => docker.calls.map(c => `${c.method} ${c.path}`),
    forget: () => { docker.calls.length = 0; },
    answer: (method, p, what, times = Infinity) => { told.unshift({ method, path: p, what, times }); return docker; },
    box(name, { labels = {}, running = true, created = 0, startedAt, image = 'sha256:base', exit = 0, stats, logs, mounts } = {}) {
      const c = { Id: 'id-of-' + name, name, Labels: { 'sleutel.sandbox': '1', ...labels }, running, StartedAt: startedAt || stamp(), Created: created, ImageID: image, ExitCode: exit, stats, logs, mounts };
      containers.set(name, c); return c;
    },
    volume(name, labels = {}, { createdAt, size } = {}) {
      const v = { Name: name, Labels: { 'sleutel.sandbox': '1', ...labels }, CreatedAt: createdAt || stamp(), ...(size == null ? {} : { size }) };
      volumes.set(name, v); return v;
    },
    tmpVolume(name, { createdAt, dangling = true } = {}) {
      const v = { Name: name, Labels: { 'sleutel.tmp': '1' }, CreatedAt: createdAt || stamp(), dangling };
      volumes.set(name, v); return v;
    },
    image(id, { tags = [], labels = {}, created = 0, ...more } = {}) {
      const im = { Id: id, RepoTags: tags, Labels: labels, Created: created, ...more };
      images.set(id, im); return im;
    },
  });
}

// The programs the runner starts in a sandbox, called like exec of lib/exec.js: exec(name, cmd, how).
// It writes down every one and answers what it was told. A program nobody said anything about ends well, without
// output.
//   exec.answer(test, what, times)   test: a piece of the command, or a pattern for it. what: { stdout, stderr,
//       exit, cut, late }, an Error to fail with, or a function of the call that gives one of those.
//       A program called with how.stdout (a stream) writes its stdout there, and the answer says how much (sent).
//   exec.calls    every program: { name, cmd, how, text (the command as one line) }
//   exec.ran(test)   the programs whose command has this piece (or fits this pattern)
function fakeExec() {
  const told = [];
  const fits = (test, text) => typeof test === 'string' ? text.includes(test) : test.test(text);
  async function exec(name, cmd, how = {}) {
    const call = { name, cmd, how, text: cmd.join(' ') };
    exec.calls.push(call);
    const rule = told.find(r => r.times > 0 && fits(r.test, call.text));
    if (rule) rule.times--;
    const what = rule ? (typeof rule.what === 'function' ? await rule.what(call) : rule.what) : {};
    if (what instanceof Error) throw what;
    const stdout = Buffer.from(what.stdout || ''), stderr = Buffer.from(what.stderr || '');
    if (how.stdout) { if (stdout.length) how.stdout.write(stdout); return { cut: false, late: false, exit: 0, sent: stdout.length, ...what, stdout: Buffer.alloc(0), stderr }; }
    return { cut: false, late: false, exit: 0, ...what, stdout, stderr };
  }
  return Object.assign(exec, {
    calls: [],
    ran: test => exec.calls.filter(c => fits(test, c.text)),
    forget: () => { exec.calls.length = 0; },
    answer: (test, what, times = Infinity) => { told.unshift({ test, what, times }); return exec; },
  });
}

// What lib/egressdir.js gives, without a folder: it remembers what was asked of it, and says what it is told.
//   e.running: whether the proxy runs. e.dirs: the names in the folder. e.refused: { name, at, host } the proxy refused.
function fakeEgress({ installed = true, running = true } = {}) {
  const e = {
    installed, running, dirs: [], refused: [], policies: [], removed: [],
    up: () => e.installed && e.running,
    writePolicy: (name, spec) => { e.policies.push({ name, hosts: spec.hosts }); },
    blockedSince: (name, since) => e.refused.filter(r => r.name === name && r.at >= since).map(r => r.host),
    remove: name => { e.removed.push(name); },
    names: () => e.dirs,
    hostPath: name => `/srv/egress/${name}`,
  };
  return e;
}

// A checked description of an environment, as normSpec of lib/spec.js gives it: the default environment, with
// what the test wants different.
const aSpec = (over = {}) => ({ id: 'default', image: 'base', ref: 'sleutel-sandbox', net: 'none', hosts: [], scope: 'chat', storage: 'ram', workdir: '/workspace',
  memMb: 512, cpus: 1, pids: 256, diskMb: 0, idleMin: 60, setup: '', start: '', vars: [], hash: 'spec-1', ...over });

module.exports = { fakeClock, fakeSleep, endlessSleep, settle, fakeLog, tempDir, dockerError, fakeDocker, fakeExec, fakeEgress, aSpec };
