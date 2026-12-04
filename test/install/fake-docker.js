#!/usr/bin/env node
'use strict';
// A stand-in for the docker command, for the tests of install.sh. It keeps a pretend server in one file
// (FAKE_WORLD/state.json: containers, images, volumes, networks), writes every call to FAKE_WORLD/calls.log, and
// does what Docker would do as far as the installer can tell. A test puts "faults" in the state to make things go
// wrong: a container that does not start, one that starts and dies, one that never answers, a backup that fails.
// A call it does not know ends with exit status 99, so that a change in install.sh cannot pass unnoticed.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { spawnSync } = require('child_process');

const WORLD = process.env.FAKE_WORLD, FILE = path.join(WORLD, 'state.json');
const argv = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(FILE, 'utf8')), faults = state.faults || {};
const save = () => fs.writeFileSync(FILE, JSON.stringify(state, null, 1));
fs.appendFileSync(path.join(WORLD, 'calls.log'), JSON.stringify(argv) + '\n');
// The installer itself, as a terminal or kill reaches it: the outermost bash that runs install.sh, also when this call
// comes from a subshell of it ($(...)), which the signal would otherwise end without the installer hearing of it.
function installer() {
  let pid = process.ppid, found = pid;
  for (let i = 0; i < 20 && pid > 1; i++) {
    let cmd, stat;
    try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { break; }
    if (!cmd.includes('install.sh')) break;
    found = pid;
    pid = +stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1];      // "pid (name) state ppid ..."
  }
  return found;
}
// faults.signalAt: [{ call: 'rename sleutel_egress_old', signal: 'SIGTERM' }] sends the installer that signal when
// it makes a call that starts like that.
for (const s of faults.signalAt || []) if (argv.join(' ').startsWith(s.call)) process.kill(installer(), s.signal);
const out = s => process.stdout.write(s + '\n'), die = (code, msg) => { if (msg) process.stderr.write(msg + '\n'); process.exit(code); };
const unknown = () => die(99, 'fake docker: a call this stand-in does not know: docker ' + argv.join(' '));
const has = name => Object.prototype.hasOwnProperty.call(state.containers, name);
const listed = (fault, name) => (faults[fault] || []).includes(name);

// Docker's own reading of an --env-file: NAME=value per line, # for a comment, and no white space in a name.
function envFile(file) {
  const vars = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const name = line.split('=')[0];
    if (/\s/.test(name)) die(125, `docker: --env-file: invalid env file (${file}): variable '${name}' contains whitespaces\n\nRun 'docker run --help' for more information`);
    if (line.includes('=')) vars.push(line.trimStart());
  }
  return vars;
}
// The options of "docker run" this script uses, apart from the image and the command that follow them.
function runOptions(args) {
  const o = { env: [], volumes: [], flags: [] }, valued = ['--name', '--restart', '--network', '--user', '--group-add', '--cap-drop', '--security-opt', '--pids-limit', '--memory', '--health-cmd', '--health-interval', '--health-timeout', '--entrypoint'];
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    const a = args[i];
    if (a.startsWith('--env-file=')) o.env.push(...envFile(a.slice(11)));
    else if (a === '--env-file') o.env.push(...envFile(args[++i]));
    else if (a === '-e') { const v = args[++i]; o.env.push(v.includes('=') ? v : `${v}=${process.env[v] || ''}`); }
    else if (a === '-v') o.volumes.push(args[++i]);
    else if (valued.includes(a)) o[a.slice(2)] = args[++i];
    else if (['--rm', '-d', '--read-only', '-i'].includes(a)) o.flags.push(a);
    else unknown();
  }
  o.image = args[i]; o.command = args.slice(i + 1);
  return o;
}
const touchAlive = c => { if (c.egressDir) fs.writeFileSync(path.join(c.egressDir, '.alive'), ''); };

const [cmd, ...rest] = argv;
if (cmd === 'container' && rest[0] === 'inspect') process.exit(has(rest[1]) ? 0 : die(1, `Error response from daemon: No such container: ${rest[1]}`));

else if (cmd === 'inspect') {
  const name = rest[0], format = rest[2], c = state.containers[name], image = Object.values(state.images).find(i => i.id === name);
  if (rest[1] !== '--format') unknown();
  if (!c && !image) die(1, `Error: No such object: ${name}`);
  if (format === '{{range .Config.Env}}{{println .}}{{end}}') out((c || image).env.join('\n'));
  else if (!c) unknown();
  else if (format === '{{.Image}}') out(c.imageId);
  else if (format === '{{range .Mounts}}{{if eq .Destination "/usr/share/nginx/html"}}{{.Source}}{{end}}{{end}}') out(c.mounts['/usr/share/nginx/html'] || '');
  else if (format === '{{range .Mounts}}{{if eq .Destination "/etc/nginx"}}{{.Source}}{{end}}{{end}}') out(c.mounts['/etc/nginx'] || '');
  else if (format === '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}') out(Object.keys(c.networks).map(n => n + ' ').join(''));
  else if (format === '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}') out(Object.values(c.networks).map(n => n + ' ').join(''));
  else if (format === '{{.State.Status}} {{.RestartCount}}') out(`${c.status} ${c.restarts || 0}`);
  else if (format === '{{index .Config.Labels "sleutel.spec"}}') out((c.labels || {})['sleutel.spec'] || '');
  else unknown();
}

else if (cmd === 'build') {
  const tag = rest[rest.indexOf('-t') + 1];
  if (listed('buildFails', tag)) die(1, `ERROR: failed to build ${tag}: the pretend build was told to fail`);
  state.images[tag] = { id: `sha256:${tag}-${++state.n}`, env: (state.images[tag] || { env: ['PATH=/usr/local/bin:/usr/bin', 'NODE_VERSION=22.0.0'] }).env };
  save(); out(state.images[tag].id);
}

else if (cmd === 'run') {
  const o = runOptions(rest), script = o.command.join(' ');
  if (!state.images[o.image]) die(125, `Unable to find image '${o.image}:latest' locally`);
  if (o.flags.includes('-d')) {
    if (has(o.name)) die(125, `docker: Error response from daemon: Conflict. The container name "/${o.name}" is already in use.`);
    if (faults.runRefused && faults.runRefused[o.name]) die(125, 'docker: Error response from daemon: ' + faults.runRefused[o.name]);
    const dies = listed('dies', o.name), egress = o.volumes.map(v => v.split(':')).find(v => v[1] === '/egress');
    const env = [];      // a name that is given twice has its last value
    for (const v of o.env) { const k = v.split('=')[0], at = env.findIndex(e => e.split('=')[0] === k); if (at > -1) env[at] = v; else env.push(v); }
    const c = state.containers[o.name] = { image: o.image, imageId: state.images[o.image].id, env, networks: { [o.network]: `172.30.0.${++state.n}` }, mounts: {}, volumes: o.volumes, restart: o.restart,
      status: dies ? 'restarting' : 'running', restarts: dies ? 3 : 0, answers: !dies && !listed('silent', o.name), made: ++state.n,
      egressDir: o.name === 'sleutel_egress' && egress ? egress[0] : '', log: dies ? ['the pretend program was told to stop at once'] : [`${o.name} is listening`] };
    if (c.answers) touchAlive(c);
    save(); out('c0ffee' + c.made);
    if (faults.hangsUp === o.name) process.kill(installer(), 'SIGHUP');      // the terminal of the installer goes away at this moment
  }
  else if (o.entrypoint === 'node' && script === '-e 0') process.exit(0);                                            // the settings are tried: reading the files was the test
  else if (o.entrypoint === 'tar') {                                                                                 // the copy of the data
    if (faults.backup === 'fails') die(1, 'tar: write error: No space left on device');
    // The running API replaced a file while tar read the folder (BusyBox tar of the API's image): this copy only.
    if (faults.backup === 'changes once') { faults.backup = ''; save(); die(1, 'tar: ./users/u2/c415.json.7.1796373680705248.tmp: No such file or directory\ntar: error exit delayed from previous errors'); }
    if (faults.backup === 'cut off') process.stdout.write(zlib.gzipSync('the data of the pretend server').subarray(0, 12));
    else if (faults.backup !== 'empty') process.stdout.write(zlib.gzipSync('the data of the pretend server'));
  }
  else if (o.image === 'sleutel-runner' && /_ping/.test(script)) process.exit(faults.socketDenied ? 1 : 0);          // may the runner use the Docker socket?
  else if (o.image === 'sleutel-sandbox' && /^curl -sI/.test(script)) { if (faults.noInternet) process.exit(28); process.stdout.write('HTTP/2 200 \r\ncontent-type: text/html\r\n'); }
  else if (o.image === 'sleutel-sandbox' && /echo blocked/.test(script)) out(faults.firewallOpen ? 'reachable' : 'blocked');
  else unknown();
}

else if (cmd === 'exec') {
  const env = {}; let i = 0;
  for (; rest[i] && rest[i].startsWith('-'); i++) { if (rest[i] === '-e') { const [k, v] = rest[++i].split(/=(.*)/s); env[k] = v; } else if (rest[i] !== '-i') unknown(); }
  const name = rest[i], c = state.containers[name], what = rest.slice(i + 1), script = what.join(' ');
  if (!c) die(1, `Error response from daemon: No such container: ${name}`);
  if (c.status !== 'running') die(1, `Error response from daemon: container ${name} is not running`);
  if (what[0] === 'nginx' && what[1] === '-t') {
    if (faults.nginxRefuses) die(1, 'nginx: [emerg] the pretend nginx was told to refuse its configuration\nnginx: configuration file /etc/nginx/nginx.conf test failed');
    process.stderr.write('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n');
  }
  else if (what[0] === 'nginx' && what[1] === '-s' && what[2] === 'reload') process.exit(0);
  else if (what[0] === 'printenv') { const v = c.env.filter(e => e.startsWith(what[1] + '=')).pop(); if (!v) process.exit(1); out(v.slice(what[1].length + 1)); }
  else if (what[0] === 'node' && what[1] === '-e' && /\/health/.test(script)) {
    // Does it answer on its own port, or (RUNNER_URL) does the API reach the runner? A server in faults.hangs takes the
    // connection and never answers: as with fetch, the question then ends only when it has a time limit. Without
    // one it ends here after 90 seconds, which a test sees as an installer that waits for ever.
    const toRunner = /RUNNER_URL/.test(script), server = toRunner ? state.containers.sleutel_runner : c;
    if (server && listed('hangs', toRunner ? 'sleutel_runner' : name)) { if (/AbortSignal\.timeout\(\d+\)/.test(script)) process.exit(1); setTimeout(() => process.exit(1), 90000); }
    else if (toRunner) process.exit(c.answers && server && server.status === 'running' && server.answers && !faults.noWay ? 0 : 1);
    else process.exit(c.answers ? 0 : 1);
  }
  else if (what[0] === 'node' && what[1] === '-') {
    // The check of the sandbox is a script for Node: it is really run, against a pretend runner (state.runnerUrl).
    const r = spawnSync(process.execPath, ['-'], { input: fs.readFileSync(0), env: { ...process.env, ...env, RUNNER_URL: state.runnerUrl || 'http://127.0.0.1:9', RUNNER_TOKEN: 'pretend' }, encoding: 'utf8' });
    process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
  }
  else unknown();
}

else if (cmd === 'network') {
  const [what, ...a] = rest;
  if (what === 'inspect') { if (!state.networks.includes(a[0])) die(1, `Error response from daemon: network ${a[0]} not found`); if (a[1] === '--format') out('172.31.250.0/24'); }
  else if (what === 'create') { state.networks.push(a[a.length - 1]); save(); out('net' + ++state.n); }
  else if (what === 'connect') { if (faults.connectFails) die(1, 'Error response from daemon: the pretend network was told to refuse'); state.containers[a[1]].networks[a[0]] = `172.30.1.${++state.n}`; save(); }
  else unknown();
}
else if (cmd === 'volume') {
  if (rest[0] === 'create') { if (!state.volumes.includes(rest[1])) state.volumes.push(rest[1]); save(); out(rest[1]); }
  else if (rest[0] === 'inspect') process.exit(state.volumes.includes(rest[1]) ? 0 : die(1, `Error response from daemon: get ${rest[1]}: no such volume`));
  else unknown();
}
else if (cmd === 'ps') out(Object.keys(state.containers).filter(n => (state.containers[n].labels || {})['sleutel.sandbox']).join('\n'));

else if (cmd === 'rename') {
  const [from, to] = rest;
  if (!has(from)) die(1, `Error response from daemon: No such container: ${from}`);
  if (has(to) || listed('renameFails', from)) die(1, `Error response from daemon: Error when allocating new name: Conflict. The container name "/${to}" is already in use`);
  state.containers[to] = state.containers[from]; delete state.containers[from]; save();
}
else if (cmd === 'stop') {
  for (const name of rest.slice(2)) { if (!has(name)) die(1, `Error response from daemon: No such container: ${name}`); state.containers[name].status = 'exited'; }
  if (rest[0] !== '-t') unknown();
  save();
}
else if (cmd === 'start') {
  for (const name of rest) {
    if (!has(name) || listed('startFails', name)) die(1, `Error response from daemon: the pretend container ${name} cannot be started`);
    state.containers[name].status = 'running'; touchAlive(state.containers[name]);
  }
  save();
}
else if (cmd === 'rm') {
  // faults.rmLeaves: containers a removal does not get to, as when the docker command is stopped half-way (Ctrl-C).
  let missing = false, cut = false;
  for (const name of rest.slice(1)) {
    if (listed('rmLeaves', name)) { cut = true; continue; }
    if (has(name)) delete state.containers[name]; else { missing = true; process.stderr.write(`Error response from daemon: No such container: ${name}\n`); }
  }
  if (rest[0] !== '-f') unknown();
  save(); process.exit(cut ? 130 : missing ? 1 : 0);
}
else if (cmd === 'logs') { const c = state.containers[rest[rest.length - 1]]; if (!c) die(1, 'Error response from daemon: No such container'); out((c.log || []).join('\n')); }
else if (cmd === 'info') out(WORLD);
else unknown();
