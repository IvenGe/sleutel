'use strict';
// install.sh, run from start to end on a pretend server (see lib.js): what it does to the containers and in which
// order, what it keeps, what it says when something goes wrong, and that a failed update leaves what ran before.
//   node --test test/install/installer.test.js
// It needs no Docker and no server. What these tests cannot show (the real nginx, the real Docker) is listed in
// the README under Deploy.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { world, REPO, sleep } = require('./lib');

const PARTS = ['sleutel_api', 'sleutel_egress', 'sleutel_runner'];
// The docker calls of a run, each as one line, and where a call stands among them.
const lines = r => r.calls.map(c => c.join(' '));
const at = (r, re) => lines(r).findIndex(l => re.test(l));
const touched = r => lines(r).filter(l => /^(rename|stop|start|rm|run -d|network connect|build) /.test(l));
// Which containers are there: name -> the number the pretend Docker gave it when it was made, and whether it runs.
const made = w => Object.fromEntries(w.names().map(n => [n, `${w.state().containers[n].made} ${w.state().containers[n].status}`]));
const envOf = (w, name) => w.state().containers[name].env;
const lastLine = r => r.out.trim().split('\n').pop();

let w;      // a server that has Sleutel already: most tests update it
before(async () => {
  w = world();
  const first = await w.install(['aud-of-the-first-run']);
  assert.equal(first.code, 0, first.out);
  // What somebody gave the API by hand, as "docker run -e ..." once did: it exists nowhere but in that container.
  w.change(s => { s.containers.sleutel_api.env.push('ALLOWED_EMAILS=me@example.com', 'SITE_ANTHROPIC_KEY=key-given-by-hand'); });
});
after(() => { if (w) w.remove(); });
beforeEach(() => { w.change(s => { s.faults = {}; }); w.sandbox.answer = null; for (const f of ['api.env']) fs.rmSync(path.join(w.etc, f), { force: true }); });

/* ---------------- a run that works ---------------- */

test('a first install starts the three containers, writes the vhost and the page, and ends with Done', async () => {
  const fresh = world();
  try {
    const r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    assert.match(lastLine(r), /^Done\. Open https:\/\/sleutel\.schreiffaut\.be/);
    assert.deepEqual(fresh.names(), PARTS);
    assert.ok(envOf(fresh, 'sleutel_api').includes('CF_ACCESS_AUD=aud-1'));
    assert.match(fs.readFileSync(fresh.conf, 'utf8'), /location \/app\/ \{\s+add_header Cache-Control "public, max-age=31536000, immutable";/);
    assert.match(fs.readFileSync(path.join(fresh.site, 'index.html'), 'utf8'), /<script type="module" src="\/app\/[0-9a-f]{12}\/main\.js"><\/script>/);
    assert.deepEqual(lines(r).filter(l => /^(rename|stop|rm) /.test(l)), [], 'nothing ran before, so nothing is set aside or removed');
    assert.doesNotMatch(r.out, /FAILED|!!/);
  } finally { fresh.remove(); }
});

test('without an AUD tag a first install stops and says where to find it', async () => {
  const fresh = world();
  try {
    const r = await fresh.install([]);
    assert.equal(r.code, 1);
    assert.match(r.out, /Give the AUD tag/);
    assert.deepEqual(touched(r), []);
  } finally { fresh.remove(); }
});

test('an update sets the old containers aside, starts the new ones, asks whether they answer, and only then removes the old ones', async () => {
  const old = made(w);
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const renamed = at(r, /^rename sleutel_api sleutel_api_old$/), stopped = at(r, /^stop -t 1 sleutel_egress_old sleutel_runner_old sleutel_api_old$/), started = at(r, /^run -d --name sleutel_api /);
  const asked = at(r, /^exec sleutel_api node -e fetch\(.*\/api\/health/), way = at(r, /^exec sleutel_api node -e fetch\(process\.env\.RUNNER_URL/), removed = at(r, /^rm -f sleutel_egress_old sleutel_runner_old sleutel_api_old$/);
  assert.ok(renamed > -1 && renamed < stopped && stopped < started && started < asked && asked < way && way < removed, `the order was:\n${touched(r).join('\n')}`);
  assert.equal(lines(r).filter(l => /^rm /.test(l)).length, 1, 'the only thing removed is what was set aside');
  assert.deepEqual(w.names(), PARTS);
  for (const name of PARTS) { assert.notEqual(made(w)[name], old[name], `${name} is a new container`); assert.match(made(w)[name], / running$/); }
  assert.match(lastLine(r), /^Done\./);
});

test('what the API was given by hand goes on to the new one, and the AUD tag need not be given again', async () => {
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  for (const v of ['CF_ACCESS_AUD=aud-of-the-first-run', 'ALLOWED_EMAILS=me@example.com', 'SITE_ANTHROPIC_KEY=key-given-by-hand', 'CF_TEAM_DOMAIN=https://dailysurvival.cloudflareaccess.com']) assert.ok(envOf(w, 'sleutel_api').includes(v), v);
  assert.match(r.out, /kept from the running sleutel_api: .*ALLOWED_EMAILS.*SITE_ANTHROPIC_KEY/);
  assert.doesNotMatch(r.out, /key-given-by-hand/, 'a key is never printed');
});

/* ---------------- installer-removes-first: nothing that runs goes before its replacement works ---------------- */

for (const [file, bad, what] of [['api.env', 'export SITE_ANTHROPIC_KEY=abc', 'sleutel_api'], ['api.env', 'MAX_BODY_MB = 50', 'sleutel_api'], ['runner.env', 'export MAX_PER_USER=5', 'sleutel_runner']]) {
  test(`a line in ${file} that Docker cannot read ("${bad}") stops the run before a container is touched`, async () => {
    const old = made(w), keep = fs.existsSync(path.join(w.etc, file)) ? fs.readFileSync(path.join(w.etc, file), 'utf8') : null;
    fs.appendFileSync(path.join(w.etc, file), bad + '\n');
    try {
      const r = await w.install([]);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, new RegExp(`Docker does not take the settings for ${what}:\\n\\s+docker: --env-file: invalid env file \\(.*${file.replace('.', '\\.')}\\): variable '.*' contains whitespaces`));
      assert.match(r.out, /without "export" and without spaces around the =/);
      assert.match(lastLine(r), /Nothing was changed: what ran before this run still runs\./);
      assert.deepEqual(touched(r).filter(l => !/^build /.test(l)), [], 'no container was renamed, stopped, removed or started');
      assert.deepEqual(made(w), old);
    } finally { if (keep === null) fs.rmSync(path.join(w.etc, file)); else fs.writeFileSync(path.join(w.etc, file), keep); }
  });
}

test('a new API that does not answer: the new containers are taken away and the ones from before run again', async () => {
  const old = made(w), page = fs.statSync(path.join(w.site, 'index.html')).mtimeMs;
  w.change(s => { s.faults.silent = ['sleutel_api']; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! The new sleutel_api does not work: the API does not answer on its port\. The last lines it wrote:/);
  for (const name of PARTS) assert.match(r.out, new RegExp(`${name}: the one from before is running again`));
  assert.deepEqual(made(w), old, 'the same containers as before the run, and they run');
  assert.ok(at(r, /^rm -f sleutel_egress sleutel_runner sleutel_api$/) < at(r, /^rename sleutel_egress_old sleutel_egress$/), 'the new ones go before the old ones get their names back');
  assert.ok(at(r, /^exec nginx_schreiffaut_webserver nginx -s reload$/) > at(r, /^start sleutel_api$/), 'nginx is told to look the containers up again');
  assert.equal(fs.statSync(path.join(w.site, 'index.html')).mtimeMs, page, 'the page was not touched');
  assert.match(lastLine(r), /Solve what the lines above say and run this script again\./);
  assert.doesNotMatch(r.out, /^Done\./m);
});

test('a new API that takes the connection and never answers is given up on in time, and the ones from before run again', async () => {
  const old = made(w);
  w.change(s => { s.faults.hangs = ['sleutel_api']; });
  const r = await w.install([], { limit: 60000 });
  assert.ok(!r.killed, 'after a minute the installer still waited for an answer, with the containers from before stopped');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! The new sleutel_api does not work: the API does not answer on its port\./);
  assert.deepEqual(made(w), old);
});

test('a new container that stops by itself is noticed at once, and its last words are shown', async () => {
  const old = made(w), log = path.join(w.dir, 'other.log'), sleeps = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split('\n').filter(l => l.startsWith('sleep ')).length, n = sleeps();
  w.change(s => { s.faults.dies = ['sleutel_runner']; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! The new sleutel_runner does not work: the runner does not answer on its port\. The last lines it wrote:\n\s+\| the pretend program was told to stop at once/);
  assert.ok(sleeps() - n <= 1, `it waited ${sleeps() - n} seconds for a container that Docker keeps starting again`);
  assert.deepEqual(made(w), old);
});

test('a proxy that does not come up, and an API that cannot reach the runner, undo the update as well', async () => {
  const old = made(w);
  w.change(s => { s.faults.silent = ['sleutel_egress']; });
  let r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! The new sleutel_egress does not work: the egress proxy does not keep .*\.alive fresh/);
  assert.deepEqual(made(w), old);
  w.change(s => { s.faults = { noWay: true }; });
  r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! The new sleutel_runner does not work: the API cannot reach the runner \(network sleutel_internal\)/);
  assert.deepEqual(made(w), old);
});

test('a container that Docker refuses to start, or a step that fails in between: what was set aside comes back', async () => {
  const old = made(w);
  w.change(s => { s.faults.runRefused = { sleutel_runner: 'failed to set up container networking: the pretend network is gone' }; });
  let r = await w.install([]);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /the pretend network is gone/);
  assert.match(r.out, /!! install\.sh stopped: line \d+ did not work \(exit status 125\)\.\n!! The containers could not be replaced\. That is undone:/);
  assert.deepEqual(made(w), old);
  w.change(s => { s.faults = { connectFails: true }; });      // all three new ones are there when this one fails
  r = await w.install([]);
  assert.notEqual(r.code, 0, r.out);
  assert.deepEqual(made(w), old);
  w.change(s => { s.faults = { renameFails: ['sleutel_runner'] }; });      // half-way setting aside
  r = await w.install([]);
  assert.notEqual(r.code, 0, r.out);
  assert.deepEqual(made(w), old);
});

test('a first install whose containers do not work leaves none behind', async () => {
  const fresh = world();
  try {
    fresh.change(s => { s.faults.silent = ['sleutel_api']; });
    const r = await fresh.install(['aud-1']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /the new containers were taken away again; there were none before/);
    assert.deepEqual(fresh.names(), []);
    assert.ok(!fs.existsSync(fresh.conf) && !fs.existsSync(path.join(fresh.site, 'index.html')), 'no vhost and no page for an API that does not run');
  } finally { fresh.remove(); }
});

test('the settings of the API are copied next to the backup, for root only', async () => {
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const dir = /^backup:\s+(\S+)/m.exec(r.out)[1], copy = path.join(dir, 'api.env');
  assert.equal(fs.statSync(copy).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  const text = fs.readFileSync(copy, 'utf8');
  for (const v of ['CF_ACCESS_AUD=aud-of-the-first-run', 'ALLOWED_EMAILS=me@example.com', 'SITE_ANTHROPIC_KEY=key-given-by-hand']) assert.ok(text.split('\n').includes(v), v);
  assert.doesNotMatch(text, /RUNNER_TOKEN|^PATH=/m, 'not what the image or this script sets');
});

test('when the API container is gone, its settings come from the copy of the last run instead of being lost', async () => {
  const ok = await w.install([]);
  assert.equal(ok.code, 0, ok.out);
  w.change(s => { delete s.containers.sleutel_api; });      // what a run of the old installer left after a bad api.env
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /settings:\s+there is no sleutel_api container; its settings are taken from the copy an earlier run kept, .*\/api\.env/);
  for (const v of ['CF_ACCESS_AUD=aud-of-the-first-run', 'ALLOWED_EMAILS=me@example.com', 'SITE_ANTHROPIC_KEY=key-given-by-hand']) assert.ok(envOf(w, 'sleutel_api').includes(v), v);
  assert.deepEqual(w.names(), PARTS);
});

test('a run that was cut off with the old containers set aside: they are put back before anything else', async () => {
  const old = made(w);
  w.change(s => { for (const n of PARTS) { s.containers[n + '_old'] = s.containers[n]; delete s.containers[n]; s.containers[n + '_old'].status = 'exited'; } s.faults.buildFails = ['sleutel-api']; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);      // the build fails, so this run does nothing after settling what the cut-off run left
  assert.match(r.out, /== an earlier run was cut off while it replaced the containers/);
  assert.deepEqual(made(w), old, 'the containers from before are back under their names, and they run');
});

test('a run that was cut off after its new containers answered: the ones it had set aside are removed', async () => {
  const now = made(w);
  w.change(s => { for (const n of PARTS) s.containers[n + '_old'] = { ...s.containers[n], status: 'exited', made: 1 }; s.faults.buildFails = ['sleutel-api']; });
  fs.writeFileSync(path.join(w.root, 'var', 'lib', 'sleutel', 'egress', '.alive'), '');      // the proxy of that run is alive
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /the new containers of that run work; the old ones it had set aside are removed/);
  assert.deepEqual(made(w), now);
});

test('a run that was cut off with a new container that does not answer: that one goes and the old ones come back', async () => {
  w.change(s => { for (const n of PARTS) { s.containers[n + '_old'] = { ...s.containers[n], status: 'exited', made: 1000 + s.containers[n].made }; } s.containers.sleutel_api.answers = false; s.faults.buildFails = ['sleutel-api']; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.names(), PARTS);
  for (const n of PARTS) assert.match(made(w)[n], /^1\d{3,} running$/, `${n} is the one that was set aside`);
  w.change(s => { s.faults = {}; });
  assert.equal((await w.install([])).code, 0, 'and the next run goes through');
});

test('the script is stopped (its terminal goes away) while the new containers start: the old ones come back', async () => {
  const old = made(w);
  w.change(s => { s.faults.hangsUp = 'sleutel_runner'; });
  const r = await w.install([]);
  assert.equal(r.code, 129, r.out);
  assert.match(r.out, /!! The containers could not be replaced\. That is undone:/);
  assert.deepEqual(made(w), old);
});

test('a second signal while the old containers are put back does not leave that half done', async () => {
  const old = made(w);
  // The terminal goes away when the new runner was started; the undoing starts, and then the script is killed as well.
  w.change(s => { s.faults.hangsUp = 'sleutel_runner'; s.faults.signalAt = [{ call: 'rename sleutel_egress_old sleutel_egress', signal: 'SIGTERM' }]; });
  const r = await w.install([]);
  assert.equal(r.code, 129, r.out);
  assert.deepEqual(made(w), old);
});

test('Ctrl-C, a terminal that goes away or kill while the old containers are removed: the new ones stay, and the next run removes what is left', async () => {
  for (const [signal, code] of [['SIGINT', 130], ['SIGHUP', 129], ['SIGTERM', 143]]) {
    const old = made(w);
    // The new containers answered, so the ones from before are being removed when the signal comes; that removal is
    // cut off before it gets to the old API.
    w.change(s => { s.faults = { signalAt: [{ call: 'rm -f sleutel_egress_old', signal }], rmLeaves: ['sleutel_api_old'] }; });
    const r = await w.install([]);
    assert.equal(r.code, code, r.out);
    for (const name of PARTS) { assert.notEqual(made(w)[name], old[name], `${signal}: ${name} is the new one`); assert.match(made(w)[name], / running$/, `${signal}: ${name}\n${r.out}`); }
    assert.equal(made(w).sleutel_api_old, old.sleutel_api.replace(/running$/, 'exited'), `${signal}: the old API is left, stopped`);
    assert.doesNotMatch(r.out, /could not be put back|That is undone|the one from before is running again/, signal);
    assert.match(r.out, /!! This run stopped while it removed the containers from before\. The new ones run\.\n {3}What is left of the old ones is stopped \(sleutel_api_old\); the next run of this script removes it\./, signal);
    w.change(s => { s.faults = {}; });
    const next = await w.install([]);
    assert.equal(next.code, 0, next.out);
    assert.match(next.out, /the new containers of that run work; the old ones it had set aside are removed/);
    assert.deepEqual(w.names(), PARTS);
  }
});

test('old containers that cannot be removed stay stopped; the next run removes them first, and stops when it cannot either', async () => {
  const old = made(w);
  w.change(s => { s.faults = { rmLeaves: ['sleutel_runner_old'] }; });
  let r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /!! The containers from before could not all be removed\. What is left of them is stopped \(sleutel_runner_old\)\.\n {3}The next run of this script removes it first\./);
  assert.match(lastLine(r), /^Done\./, 'the new ones work, so the run goes on');
  assert.equal(made(w).sleutel_runner_old, old.sleutel_runner.replace(/running$/, 'exited'));
  const now = made(w);
  // The next run cannot remove it either: the old runner would be in the way of setting the new one aside.
  r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /== an earlier run was cut off while it replaced the containers\n!! The containers from before could not all be removed\. What is left of them is stopped \(sleutel_runner_old\)\.\n {3}The new containers of that run work\. Remove what is left of the old ones by hand \(docker rm -f\), then run this script again\./);
  assert.deepEqual(touched(r), ['rm -f sleutel_runner_old'], 'nothing else was touched');
  assert.deepEqual(made(w), now);
  w.change(s => { s.faults = {}; });
  r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /the new containers of that run work; the old ones it had set aside are removed/);
  assert.deepEqual(w.names(), PARTS);
});

test('whoever reads the output goes away (install.sh | tee, and Ctrl-C) while the containers are replaced: the old ones come back', async () => {
  const old = made(w);
  w.change(s => { s.faults.silent = ['sleutel_api']; });      // the new API does not answer, so the next thing the script does is say so
  const r = await w.install([], { deafAt: /== egress proxy, runner and API/ });
  assert.notEqual(r.code, 0);
  assert.deepEqual(made(w), old, 'the script was not killed by writing to nobody: it put the old containers back');
});

test('a run that was cut off while it put the old containers back: one that has its name again but does not run is started', async () => {
  const old = made(w);
  w.change(s => { s.containers.sleutel_egress.status = 'exited'; for (const n of ['sleutel_runner', 'sleutel_api']) { s.containers[n + '_old'] = s.containers[n]; delete s.containers[n]; s.containers[n + '_old'].status = 'exited'; } s.faults.buildFails = ['sleutel-api']; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(made(w), old);
});

/* ---------------- installer-silent-backup: the data is copied or the run stops; checks that fail are said ---------------- */

test('the data is copied with the image that was just built, before a container is touched', async () => {
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const copy = at(r, /^run --rm --user 0 --network none --entrypoint tar -v sleutel_data:\/data:ro sleutel-api czf - -C \/data \.$/);
  assert.ok(copy > at(r, /^build -q -t sleutel-api /) && copy < at(r, /^rename /), lines(r).join('\n'));
  assert.ok(!lines(r).some(l => /alpine/.test(l)), 'no image that has to be downloaded');
  const dir = /^backup:\s+(\S+) \(page, vhost, settings and data\)/m.exec(r.out)[1];
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'sleutel_data.tgz'))).toString(), 'the data of the pretend server');
});

test('a file the running API replaces while the data is copied: the copy is made again, and the update goes on', async () => {
  w.change(s => { s.faults.backup = 'changes once'; });
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.equal(lines(r).filter(l => / --entrypoint tar /.test(l)).length, 2, 'copied twice');
  assert.match(r.out, /^ {3}the copy of the data did not work \(tar: \.\/users\/u2\/c415\.json\.7\.1796373680705248\.tmp: No such file or directory\); it is made again$/m);
  const dir = /^backup:\s+(\S+) \(page, vhost, settings and data\)/m.exec(r.out)[1];
  assert.equal(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'sleutel_data.tgz'))).toString(), 'the data of the pretend server');
  assert.match(lastLine(r), /^Done\./);
});

for (const [fault, why, said] of [['fails', 'tar cannot write it', 'tar: write error: No space left on device'], ['empty', 'the archive is empty', 'what came out cannot be read back'],
  ['cut off', 'the archive is cut off', 'what came out cannot be read back']]) {
  test(`a copy of the data that fails (${why}) stops the run, and nothing was touched`, async () => {
    const old = made(w);
    w.change(s => { s.faults.backup = fault; });
    const r = await w.install([]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /The data \(volume sleutel_data\) could not be copied to .*, so the update stops here\. Nothing was changed/);
    assert.equal(lines(r).filter(l => / --entrypoint tar /.test(l)).length, 3, 'tried three times');
    assert.ok(r.out.includes(`It was tried three times; the last time: ${said}.`), r.out);
    assert.match(r.out, /^\d+ MB are free on that disk\. Older backups are in .*\/plugin-updates\.$/m);
    assert.deepEqual(touched(r).filter(l => !/^build /.test(l)), []);
    assert.deepEqual(made(w), old);
    const dir = fs.readdirSync(w.backups).sort().pop();
    assert.deepEqual(fs.readdirSync(path.join(w.backups, dir)).filter(f => /sleutel_data/.test(f)), [], 'no half archive is left');
  });
}

test('the newest five backups stay whole; of older ones only a vhost that differs from the one in use', async () => {
  for (const d of fs.readdirSync(w.backups)) fs.rmSync(path.join(w.backups, d), { recursive: true });
  const vhost = fs.readFileSync(w.conf, 'utf8'), stamp = i => `sleutel-2026010${i}-120000`;
  for (let i = 1; i <= 7; i++) {
    const d = path.join(w.backups, stamp(i)); fs.mkdirSync(d);
    for (const f of ['index.html', 'api.env']) fs.writeFileSync(path.join(d, f), 'old ' + f);
    fs.writeFileSync(path.join(d, 'sleutel_data.tgz'), zlib.gzipSync('old data ' + i));
    fs.writeFileSync(path.join(d, 'sleutel.conf'), i === 2 ? vhost + '\n# location /anthropic/ { ... }   added by hand\n' : vhost);
  }
  fs.mkdirSync(path.join(w.backups, 'other-site-20250101')); fs.writeFileSync(path.join(w.backups, 'other-site-20250101', 'sleutel_data.tgz'), 'not ours');
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const left = Object.fromEntries(fs.readdirSync(w.backups).sort().map(d => [d, fs.readdirSync(path.join(w.backups, d)).sort().join(' ')]));
  const newest = Object.keys(left).filter(d => d.startsWith('sleutel-')).pop();
  assert.deepEqual(left, { 'other-site-20250101': 'sleutel_data.tgz', [stamp(2)]: 'sleutel.conf', [stamp(4)]: 'api.env index.html sleutel.conf sleutel_data.tgz', [stamp(5)]: 'api.env index.html sleutel.conf sleutel_data.tgz',
    [stamp(6)]: 'api.env index.html sleutel.conf sleutel_data.tgz', [stamp(7)]: 'api.env index.html sleutel.conf sleutel_data.tgz', [newest]: 'api.env index.html sleutel.conf sleutel_data.tgz' });
  assert.match(fs.readFileSync(path.join(w.backups, stamp(2), 'sleutel.conf'), 'utf8'), /added by hand/);
});

test('backups of runs that stopped before they copied the data do not push older copies of the data out', async () => {
  for (const d of fs.readdirSync(w.backups)) fs.rmSync(path.join(w.backups, d), { recursive: true });
  const stamp = i => `sleutel-2026020${i}-120000`;
  // Six runs that copied the data, then three that stopped before they did (a build that failed, for example).
  for (let i = 1; i <= 9; i++) {
    const d = path.join(w.backups, stamp(i)); fs.mkdirSync(d);
    for (const f of ['index.html', 'api.env', 'sleutel.conf']) fs.writeFileSync(path.join(d, f), 'old ' + f);
    if (i <= 6) fs.writeFileSync(path.join(d, 'sleutel_data.tgz'), zlib.gzipSync('old data ' + i));
  }
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const withData = fs.readdirSync(w.backups).filter(d => fs.existsSync(path.join(w.backups, d, 'sleutel_data.tgz'))).sort();
  assert.deepEqual(withData.slice(0, 4), [stamp(3), stamp(4), stamp(5), stamp(6)], 'the four newest copies of the data before this run stay');
  assert.equal(withData.length, 5, 'with the one of this run, and no other');
  for (const i of [7, 8, 9]) assert.deepEqual(fs.readdirSync(path.join(w.backups, stamp(i))).sort(), ['api.env', 'index.html', 'sleutel.conf'], `${stamp(i)} stays whole`);
});

test('runs stopped while they copy the data leave no archive, and an archive that cannot be read back does not count as a copy', async () => {
  for (const d of fs.readdirSync(w.backups)) fs.rmSync(path.join(w.backups, d), { recursive: true });
  const stamp = i => `sleutel-2026030${i}-120000`, readable = d => { try { zlib.gunzipSync(fs.readFileSync(path.join(w.backups, d, 'sleutel_data.tgz'))); return true; } catch { return false; } };
  for (let i = 1; i <= 6; i++) {
    const d = path.join(w.backups, stamp(i)); fs.mkdirSync(d);
    // The newest of these is what an older version of this script left when tar stopped half-way: the start of an archive.
    fs.writeFileSync(path.join(d, 'sleutel_data.tgz'), i < 6 ? zlib.gzipSync('old data ' + i) : zlib.gzipSync('old data ' + i).subarray(0, 12));
  }
  // What a run left that was killed (kill -9, the server went down) while it copied: it had no time to clean up.
  const killed = path.join(w.backups, stamp(7)); fs.mkdirSync(killed);
  fs.writeFileSync(path.join(killed, 'api.env'), 'old api.env'); fs.writeFileSync(path.join(killed, 'sleutel_data.tgz.part'), zlib.gzipSync('half').subarray(0, 12));
  // Ctrl-C and a terminal that goes away while tar writes the archive (it has written its start when the signal comes).
  for (const [signal, code] of [['SIGINT', 130], ['SIGHUP', 129]]) {
    await sleep(1100);      // a backup is named after the second it was made in
    w.change(s => { s.faults = { backup: 'cut off', signalAt: [{ call: 'run --rm --user 0', signal }] }; });
    const r = await w.install([]);
    assert.equal(r.code, code, r.out);
    const dir = fs.readdirSync(w.backups).sort().pop();
    assert.deepEqual(fs.readdirSync(path.join(w.backups, dir)).filter(f => /sleutel_data/.test(f)), [], `${signal}: no archive and no half of one is left in ${dir}`);
  }
  await sleep(1100);
  w.change(s => { s.faults = {}; });
  const r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  const copies = fs.readdirSync(w.backups).sort().filter(readable);
  assert.deepEqual(copies.slice(0, 4), [stamp(2), stamp(3), stamp(4), stamp(5)], 'the four newest copies that can be read back stay');
  assert.equal(copies.length, 5, 'with the one of this run');
  assert.ok(!fs.existsSync(path.join(w.backups, stamp(1), 'sleutel_data.tgz')), 'the oldest one goes: five copies are kept');
  assert.deepEqual(fs.readdirSync(killed), ['api.env'], 'the half copy of the killed run is gone, the rest of its backup stays');
});

test('nginx that refuses its configuration is a failed check, also when this run did not change that configuration', async () => {
  w.change(s => { s.faults.nginxRefuses = true; });
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /!! nginx does not accept its configuration \(see above\) and was not asked to load it again\./);
  assert.match(r.out, /^ {2}FAILED {2}nginx: its configuration does not pass nginx -t, so nginx would not start again \(see above\)$/m);
  assert.ok(!lines(r).includes('exec nginx_schreiffaut_webserver nginx -s reload'), 'nginx was not asked to load it');
  assert.match(lastLine(r), /^FAILED: 1 of the checks above did not pass/);
  assert.doesNotMatch(r.out, /^Done\./m);
  assert.deepEqual(w.names(), PARTS, 'the containers were replaced all the same: they work');
});

test('a vhost of --nginx that nginx refuses: the one from before is put back, and the run says FAILED', async () => {
  const original = fs.readFileSync(w.conf, 'utf8'), byHand = original + '\n# location /anthropic/ { ... }   added by hand\n';
  fs.writeFileSync(w.conf, byHand);
  w.change(s => { s.faults.nginxRefuses = true; });
  try {
    const r = await w.install(['--nginx']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /The vhost from before this\n {3}run was put back; the new one is in .*\/sleutel\.conf\.refused/);
    assert.equal(fs.readFileSync(w.conf, 'utf8'), byHand);
    assert.match(r.out, /^ {2}FAILED {2}nginx: the vhost of this run was refused, so the vhost from before is still in use$/m);
    assert.match(lastLine(r), /^FAILED: 1 of the checks above did not pass/);
  } finally { fs.writeFileSync(w.conf, original); }
});

test('a check that fails is marked FAILED, the last line says so, and the exit status is 1', async () => {
  w.sandbox.answer = (route, body) => route === '/run' && body.env.id === 'check-none' ? { stdout: '0\n42\n', stderr: '' } : null;      // commands run as root: that must never pass
  let r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^ {2}FAILED {2}a command, as user 1000: 0 42 \(it should be: 1000 42\)$/m);
  assert.match(r.out, /^ {2}FAILED {2}sandbox: the sandbox computer does not work as it should/m);
  assert.match(lastLine(r), /^FAILED: 1 of the checks above did not pass/);
  assert.doesNotMatch(r.out, /^Done\./m);

  w.sandbox.answer = route => route === '/status' ? { error: 'The sandbox image is missing.' } : null;
  r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^ {2}FAILED {2}The sandbox image is missing\.$/m);

  w.sandbox.answer = null; w.change(s => { s.faults = { firewallOpen: true, noInternet: true }; });
  r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^ {2}FAILED {2}firewall: a sandbox must not reach nginx on this server, and the check says "reachable"/m);
  assert.match(r.out, /^ {2}FAILED {2}sandbox internet: /m);
  assert.match(lastLine(r), /^FAILED: 2 of the checks above did not pass/);
});

test('an API that takes everyone for one user (DEV_EMAIL) fails the sign-in check', async () => {
  fs.writeFileSync(path.join(w.etc, 'api.env'), 'DEV_EMAIL=dev@example.com\n');
  const r = await w.install([]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^ {2}FAILED {2}sign-in: without a login the API must answer 401, and it answers 200$/m);
  assert.match(r.out, /!! sleutel_api runs with DEV_EMAIL/);
  fs.writeFileSync(path.join(w.etc, 'api.env'), 'DEV_EMAIL=\n');      // the way the installer names to take it away
  const again = await w.install([]);
  assert.equal(again.code, 0, again.out);
});

test('a vhost without the /api/ and /share/ routes fails the checks that need them, and the run says which', async () => {
  const vhost = fs.readFileSync(w.conf, 'utf8');
  fs.writeFileSync(w.conf, 'server { listen 80; root /usr/share/nginx/html/sleutel; location / { try_files $uri /index.html; } }\n');
  try {
    const r = await w.install([]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /!! That vhost has no \/api\/ route/);
    assert.match(r.out, /^ {2}FAILED {2}health: the API does not answer through nginx/m);
    assert.match(r.out, /^ {2}FAILED {2}share route: a link that does not exist gives 200 instead of 404/m);
    assert.match(lastLine(r), /^FAILED: 3 of the checks above did not pass/);
    assert.deepEqual(w.names(), PARTS, 'the containers were replaced all the same: they do answer');
  } finally { fs.writeFileSync(w.conf, vhost); }
});

test('workspaces on disk that were turned off (MAX_DISK_MB=0) are not a failed check', async () => {
  const env = path.join(w.etc, 'runner.env'), keep = fs.readFileSync(env, 'utf8');
  fs.appendFileSync(env, 'MAX_DISK_MB=0\n');
  w.sandbox.answer = route => route === '/status' ? { ok: true, images: [{ key: 'base' }], nets: ['none', 'limited', 'open'], storage: ['ram'], limits: { memMb: 4096 } } : null;
  try {
    const r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /workspaces on disk: turned off \(MAX_DISK_MB=0\)/);
    fs.writeFileSync(env, keep);
    const broken = await w.install([]);      // the same answer without that setting means the disk is not usable
    assert.equal(broken.code, 1, broken.out);
    assert.match(broken.out, /^ {2}FAILED {2}workspaces on disk: not available \(it should be: available\)$/m);
  } finally { fs.writeFileSync(env, keep); }
});

/* ---------------- --page: the front end alone ---------------- */

// A copy of this repository with one script changed: a new version of the page.
function changedRepo() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-repo-'));
  fs.cpSync(REPO, copy, { recursive: true, filter: s => !/\/(\.git|node_modules|test)(\/|$)/.test(s.slice(REPO.length)) });
  fs.appendFileSync(path.join(copy, 'web', 'app', 'core', 'icons.js'), '\n// changed for the test\n');
  return copy;
}

test('--page installs the new page and its scripts, builds nothing and touches no container', async () => {
  const old = made(w), copy = changedRepo(), before = fs.readdirSync(path.join(w.site, 'app')), backups = fs.readdirSync(w.backups).length;
  try {
    const r = await w.install(['--page'], { from: copy });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(lines(r).filter(l => !/^(container )?inspect nginx_schreiffaut_webserver( |$)/.test(l)), [], 'the only thing asked of Docker is where nginx keeps its pages');
    assert.deepEqual(made(w), old);
    const version = /^page: version ([0-9a-f]{12}) /m.exec(r.out)[1];
    assert.ok(!before.includes(version) && fs.existsSync(path.join(w.site, 'app', version, 'main.js')));
    assert.ok(before.every(v => fs.existsSync(path.join(w.site, 'app', v))), 'the scripts of the page before stay for tabs that are still open');
    assert.ok(fs.readFileSync(path.join(w.site, 'index.html'), 'utf8').includes(`src="/app/${version}/main.js"`));
    assert.equal(fs.readFileSync(path.join(w.site, 'sw.js'), 'utf8'), fs.readFileSync(path.join(copy, 'web', 'sw.js'), 'utf8'));
    assert.match(r.out, /^ {2}ok {6}page: nginx serves the page of this version$/m);
    assert.match(lastLine(r), /^Done\. The next visit to https:\/\/sleutel\.schreiffaut\.be gets this page/);
    assert.equal(fs.readdirSync(w.backups).length, backups, 'no backup is made: the data and the vhost are not touched');
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
});

test('--page goes alone, and only on a server that has Sleutel already', async () => {
  for (const args of [['--page', '--nginx'], ['--page', 'some-aud'], ['--no-dev', '--page']]) {
    const r = await w.install(args);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--page installs the page and nothing else/);
    assert.deepEqual(r.calls, []);
  }
  const fresh = world();
  try {
    const r = await fresh.install(['--page']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /--page is for a server that has Sleutel already\. There is no vhost .*run this script without --page first/);
    assert.ok(!fs.existsSync(fresh.site));
  } finally { fresh.remove(); }
});

test('--page says FAILED when nginx does not serve the page it installed', async () => {
  w.change(s => { s.faults.nginxDown = true; });
  const r = await w.install(['--page']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^ {2}FAILED {2}page: nginx does not serve the page of this version/m);
  assert.match(lastLine(r), /^FAILED: 4 of the checks above did not pass/);
});

test('a server without the nginx container is told so, and nothing is changed', async () => {
  const fresh = world();
  try {
    fresh.change(s => { delete s.containers.nginx_schreiffaut_webserver; });
    const r = await fresh.install(['aud-1']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /There is no container nginx_schreiffaut_webserver on this server/);
    assert.deepEqual(touched(r), []);
  } finally { fresh.remove(); }
});
