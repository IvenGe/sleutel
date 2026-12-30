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
  // An upload to the file store that is still under way (users/<hash>/files/<chat>/<fid>.up) is left out: it is worth
  // nothing in a backup, and its parts change while tar reads them.
  const copy = at(r, /^run --rm --user 0 --network none --entrypoint tar -v sleutel_data:\/data:ro sleutel-api czf - --exclude=\.\/users\/\*\/files\/\*\/\*\.up -C \/data \.$/);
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

/* ---------------- auto-update: install.sh sets up sleutel-update, and writes down what it installed ---------------- */

const { spawn, spawnSync } = require('child_process');
const UPDATE = 'var/lib/sleutel/update';
const unit = (v, name) => fs.readFileSync(path.join(v.root, 'etc', 'systemd', 'system', name), 'utf8');
const updaterOf = v => path.join(v.root, 'usr', 'local', 'sbin', 'sleutel-update');
// The lines the stand-ins for systemctl, iptables and sleep wrote, and those of systemctl alone.
const other = v => { const f = path.join(v.dir, 'other.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []; };
const systemctl = v => other(v).filter(l => l.startsWith('systemctl '));
// The settings in /etc/sleutel/update.env, without the comments.
const settingsOf = v => Object.fromEntries(fs.readFileSync(path.join(v.etc, 'update.env'), 'utf8').split('\n').filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const installedOf = v => { try { return fs.readFileSync(path.join(v.root, UPDATE, 'installed'), 'utf8').trim(); } catch { return null; } };
const versionJson = v => JSON.parse(fs.readFileSync(path.join(v.site, 'version.json'), 'utf8'));
const pageVersion = r => /^page: version ([0-9a-f]{12}) /m.exec(r.out)[1];
const autoLine = r => (r.out.match(/^(!! )?auto-update: .*$/m) || [''])[0];
const ON = 'bash install.sh --auto-update=off turns it off';

// A git checkout of this repository to install from: its files, committed once. git() runs git in it.
function checkout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-checkout-'));
  fs.cpSync(REPO, dir, { recursive: true, filter: s => !/\/(\.git|node_modules|test)(\/|$)/.test(s.slice(REPO.length)) });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '--quiet'); git('add', '-A'); git('commit', '--quiet', '-m', 'a version');
  return { dir, git, commit: git('rev-parse', 'HEAD'), remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a first install sets up the automatic updates: sleutel-update, its settings, and a timer that runs it every hour', async () => {
  const fresh = world();
  try {
    const r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    const updater = updaterOf(fresh);
    assert.equal(fs.readFileSync(updater, 'utf8'), fs.readFileSync(path.join(REPO, 'update.sh'), 'utf8'), 'update.sh of this version is sleutel-update');
    assert.equal(fs.statSync(updater).mode & 0o777, 0o755);
    assert.deepEqual(fs.readdirSync(path.dirname(updater)).filter(f => /sleutel-update/.test(f)), ['sleutel-update'], 'no temporary file is left');
    assert.deepEqual(settingsOf(fresh), { REMOTE: 'https://github.com/IvenGe/sleutel.git', BRANCH: 'main', WHEN: 'hourly', INSTALL_ARGS: '', VERIFY: '0', HTML: fresh.html });
    assert.equal(fs.statSync(path.join(fresh.etc, 'update.env')).mode & 0o777, 0o600, 'it decides what runs as root: it is root\'s alone');
    const service = unit(fresh, 'sleutel-update.service').split('\n'), timer = unit(fresh, 'sleutel-update.timer').split('\n');
    for (const l of ['Type=oneshot', `ExecStart=${updater}`, 'TimeoutStartSec=3600']) assert.ok(service.includes(l), l);
    for (const l of ['OnCalendar=hourly', 'RandomizedDelaySec=900', 'Persistent=true', 'WantedBy=timers.target']) assert.ok(timer.includes(l), l);
    assert.deepEqual(systemctl(fresh).slice(-2), ['systemctl daemon-reload', 'systemctl enable --now sleutel-update.timer'], 'the units are read again, and the timer is enabled and started');
    assert.equal(autoLine(r), `auto-update: every hour from https://github.com/IvenGe/sleutel (main); ${ON}`);
    assert.ok(r.out.indexOf(autoLine(r)) < r.out.indexOf('== checks'), 'it is said before the checks');
    // What runs, for the page: the version of its scripts, and the commit it came from (the one written down).
    const v = versionJson(fresh);
    assert.deepEqual(Object.keys(v).sort(), ['app', 'at', 'commit']);
    assert.equal(v.app, pageVersion(r));
    assert.equal(v.commit, installedOf(fresh));
    assert.match(v.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.equal(fs.statSync(path.join(fresh.site, 'version.json')).mode & 0o777, 0o644);
  } finally { fresh.remove(); }
});

test('--auto-update=off turns the timer off and stops it, daily runs it at 04:00, and without the option the setting stays', async () => {
  let r = await w.install(['--auto-update=off']);
  assert.equal(r.code, 0, r.out);
  assert.equal(settingsOf(w).WHEN, 'off');
  assert.deepEqual(systemctl(w).slice(-2), ['systemctl daemon-reload', 'systemctl disable --now sleutel-update.timer']);
  assert.equal(autoLine(r), 'auto-update: off; bash install.sh --auto-update=hourly turns it on');
  assert.match(lastLine(r), /^Done\./);
  // The sleutel-update it installed takes the settings it wrote: with WHEN=off it fetches nothing, and the page is told.
  const u = spawnSync('bash', [updaterOf(w)], { env: { ...process.env, PATH: path.join(w.dir, 'bin') + path.delimiter + process.env.PATH, SLEUTEL_TEST_ROOT: w.root }, encoding: 'utf8' });
  assert.equal(u.status, 0, u.stdout + u.stderr);
  const s = JSON.parse(fs.readFileSync(path.join(w.site, 'update.json'), 'utf8'));
  assert.equal(s.result, 'off'); assert.equal(s.auto, false);
  assert.ok(!fs.existsSync(path.join(w.root, UPDATE, 'src')), 'nothing was fetched');

  r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.equal(settingsOf(w).WHEN, 'off', 'a run without the option keeps it off');
  assert.equal(systemctl(w).pop(), 'systemctl disable --now sleutel-update.timer');

  r = await w.install(['--auto-update=daily']);
  assert.equal(r.code, 0, r.out);
  assert.equal(settingsOf(w).WHEN, 'daily');
  const timer = unit(w, 'sleutel-update.timer').split('\n');
  assert.ok(timer.includes('OnCalendar=*-*-* 04:00') && !timer.includes('OnCalendar=hourly'), timer.join('\n'));
  assert.deepEqual(systemctl(w).slice(-2), ['systemctl daemon-reload', 'systemctl enable --now sleutel-update.timer']);
  assert.equal(autoLine(r), `auto-update: every day at about 04:00 from https://github.com/IvenGe/sleutel (main); ${ON}`);

  r = await w.install([]);
  assert.equal(settingsOf(w).WHEN, 'daily', 'and a run without the option keeps it daily');
  r = await w.install(['--auto-update=hourly']);
  assert.equal(r.code, 0, r.out);
  assert.ok(unit(w, 'sleutel-update.timer').split('\n').includes('OnCalendar=hourly'));
  assert.equal(autoLine(r), `auto-update: every hour from https://github.com/IvenGe/sleutel (main); ${ON}`);
});

test('an --auto-update that is not hourly, daily or off is refused before anything is touched, and --page does not take it', async () => {
  for (const [args, said] of [[['--auto-update=weekly'], /--auto-update takes hourly, daily or off/], [['--auto-update'], /--auto-update takes hourly, daily or off/],
    [['--page', '--auto-update=off'], /--page installs the page and nothing else/]]) {
    const env = fs.readFileSync(path.join(w.etc, 'update.env'), 'utf8'), n = other(w).length;
    const r = await w.install(args);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, said);
    assert.deepEqual(r.calls, []);
    assert.equal(other(w).length, n);
    assert.equal(fs.readFileSync(path.join(w.etc, 'update.env'), 'utf8'), env);
  }
});

test('when systemctl does not work, the run says that nothing updates by itself, and that is no failed check', async () => {
  const stub = path.join(w.dir, 'bin', 'systemctl'), keep = fs.readFileSync(stub, 'utf8');
  fs.writeFileSync(stub, `#!/bin/sh\necho "systemctl $*" >> "${w.dir}/other.log"\necho "Failed to connect to bus" >&2\nexit 1\n`);
  try {
    const r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    assert.match(autoLine(r), /^!! auto-update: systemctl could not set up sleutel-update\.timer, so this server does not update by itself\. To update: sleutel-update, or git pull and bash install\.sh\.$/);
    assert.match(lastLine(r), /^Done\./);
    assert.doesNotMatch(r.out, /Failed to connect to bus/);
  } finally { fs.writeFileSync(stub, keep); }
});

test('update.env keeps what was changed by hand: only WHEN (with --auto-update), INSTALL_ARGS and HTML follow the run', async () => {
  const file = path.join(w.etc, 'update.env');
  fs.writeFileSync(file, '# mine\nREMOTE=https://someone:secret@example.org/fork.git\nBRANCH=stable\nWHEN="daily"\nVERIFY=1\nINSTALL_ARGS=\nHTML=/srv/old\nHTML=/srv/older\nNOTE=kept as it is\n', { mode: 0o664 });
  try {
    let r = await w.install(['--no-dev']);
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.readFileSync(file, 'utf8'), `# mine\nREMOTE=https://someone:secret@example.org/fork.git\nBRANCH=stable\nWHEN="daily"\nVERIFY=1\nINSTALL_ARGS=--no-dev\nHTML=${w.html}\nNOTE=kept as it is\n`);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'others may not change it any more');
    assert.equal(autoLine(r), `auto-update: every day at about 04:00 from https://example.org/fork (stable); ${ON}`);
    assert.doesNotMatch(r.out, /secret/, 'a password in REMOTE is not printed');
    r = await w.install(['--auto-update=hourly']);
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.readFileSync(file, 'utf8'), `# mine\nREMOTE=https://someone:secret@example.org/fork.git\nBRANCH=stable\nWHEN=hourly\nVERIFY=1\nINSTALL_ARGS=\nHTML=${w.html}\nNOTE=kept as it is\n`);
  } finally { fs.rmSync(file, { force: true }); }
});

test('the commit that was installed is written down, also when a check failed, with +local for changes of its own; a copy without git has none', async () => {
  const c = checkout(), copy = changedRepo();
  try {
    let r = await w.install([], { from: c.dir });
    assert.equal(r.code, 0, r.out);
    assert.equal(installedOf(w), c.commit);
    assert.deepEqual(versionJson(w), { ...versionJson(w), app: pageVersion(r), commit: c.commit });
    // A file of its own next to what is installed, such as what a run said, does not change what runs.
    fs.writeFileSync(path.join(c.dir, 'install.log'), 'what a run said\n');
    r = await w.install([], { from: c.dir });
    assert.equal(installedOf(w), c.commit);
    // A change in what is installed does; the version that runs after a check failed is written down all the same.
    fs.appendFileSync(path.join(c.dir, 'api', 'server.js'), '\n// changed on this server\n');
    w.sandbox.answer = route => route === '/status' ? { error: 'The sandbox image is missing.' } : null;
    r = await w.install([], { from: c.dir });
    assert.equal(r.code, 1, r.out);
    assert.match(lastLine(r), /^FAILED: 1 of the checks above did not pass/);
    assert.equal(installedOf(w), c.commit + '+local');
    assert.equal(versionJson(w).commit, c.commit + '+local');
    w.sandbox.answer = null;
    // A run whose new containers do not work leaves what ran before, and what is written down.
    c.git('commit', '--quiet', '-am', 'the next version');
    w.change(s => { s.faults.silent = ['sleutel_api']; });
    r = await w.install([], { from: c.dir });
    assert.equal(r.code, 1, r.out);
    assert.equal(installedOf(w), c.commit + '+local');
    w.change(s => { s.faults = {}; });
    // A copy that is not a git checkout: what runs is not known.
    r = await w.install([], { from: copy });
    assert.equal(r.code, 0, r.out);
    assert.equal(installedOf(w), null);
    assert.equal(versionJson(w).commit, null);
  } finally { c.remove(); fs.rmSync(copy, { recursive: true, force: true }); }
});

test('the API image is built with the client version of the checkout, which no setting of the container carries; a changed clients/VERSION is +local', async () => {
  const c = checkout();
  try {
    const own = fs.readFileSync(path.join(c.dir, 'clients', 'VERSION'), 'utf8').trim();
    let r = await w.install([], { from: c.dir });
    assert.equal(r.code, 0, r.out);
    assert.ok(lines(r).some(l => l.startsWith(`build -q -t sleutel-api --build-arg CLIENT_VERSION=${own} `)), lines(r).join('\n'));
    assert.ok(!envOf(w, 'sleutel_api').some(v => v.startsWith('CLIENT_VERSION=')), envOf(w, 'sleutel_api').join('\n'));
    fs.rmSync(path.join(c.dir, 'clients', 'VERSION'));
    r = await w.install([], { from: c.dir });
    assert.equal(r.code, 0, r.out);
    assert.ok(lines(r).some(l => l.startsWith('build -q -t sleutel-api --build-arg CLIENT_VERSION=none ')), lines(r).join('\n'));
    assert.equal(installedOf(w), c.commit + '+local');
  } finally { c.remove(); }
});

test('while sleutel-update or another install.sh holds the lock, install.sh stops before it touches anything; with SLEUTEL_UPDATE_HELD=1 it runs', async () => {
  const lock = path.join(w.root, 'run', 'sleutel-update.lock');
  const r0 = await w.install([]);
  assert.equal(r0.code, 0, r0.out);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const holder = spawn('bash', ['-c', 'exec 9>>"$1"; flock 9; echo held; read -r x', '_', lock], { stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    await new Promise(r => holder.stdout.once('data', r));
    const old = made(w), env = fs.readFileSync(path.join(w.etc, 'update.env'), 'utf8'), backups = fs.readdirSync(w.backups).length, n = other(w).length;
    const page = fs.statSync(path.join(w.site, 'index.html')).mtimeMs, version = fs.readFileSync(path.join(w.site, 'version.json'), 'utf8'), installed = installedOf(w);
    for (const args of [[], ['--page']]) {
      const r = await w.install(args);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /sleutel-update \(the automatic update\) or another run of install\.sh runs now, so this run does nothing\. Run it again when that is done; sleutel-update --status says what an update did\./);
      assert.deepEqual(r.calls, [], 'Docker was not asked a thing');
      assert.deepEqual(made(w), old);
      assert.equal(fs.readdirSync(w.backups).length, backups);
      assert.equal(other(w).length, n);
      assert.equal(fs.readFileSync(path.join(w.etc, 'update.env'), 'utf8'), env);
      assert.equal(fs.statSync(path.join(w.site, 'index.html')).mtimeMs, page);
      assert.equal(fs.readFileSync(path.join(w.site, 'version.json'), 'utf8'), version);
      assert.equal(installedOf(w), installed);
    }
    // sleutel-update holds the lock while it runs install.sh, and says so.
    const r = await w.install([], { env: { SLEUTEL_UPDATE_HELD: '1' } });
    assert.equal(r.code, 0, r.out);
    assert.match(lastLine(r), /^Done\./);
  } finally { holder.kill(); await new Promise(r => holder.once('exit', r)); }
  // A run of its own holds the lock while it works, and lets go of it at its end.
  const stub = path.join(w.dir, 'bin', 'systemctl'), keep = fs.readFileSync(stub, 'utf8');
  fs.writeFileSync(stub, `#!/bin/sh\nif flock -n "${lock}" true; then l=free; else l=held; fi\necho "systemctl $* lock=$l" >> "${w.dir}/other.log"\n`);
  try {
    const n = other(w).length, r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    const seen = other(w).slice(n).filter(l => l.startsWith('systemctl '));
    assert.ok(seen.length > 0 && seen.every(l => / lock=held$/.test(l)), seen.join('\n'));
    assert.equal(spawnSync('flock', ['-n', lock, 'true']).status, 0, 'the lock is free again');
  } finally { fs.writeFileSync(stub, keep); }
});

test('--page alone writes version.json, and sets up nothing of the automatic updates', async () => {
  const c = checkout(), fresh = world();
  try {
    fs.writeFileSync(fresh.conf, 'server { location /api/ { } location /app/ { } }\n');      // --page wants a server that has Sleutel
    let r = await fresh.install(['--page'], { from: c.dir });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(versionJson(fresh), { ...versionJson(fresh), app: pageVersion(r), commit: c.commit });
    assert.equal(fs.statSync(path.join(fresh.site, 'version.json')).mode & 0o777, 0o644);
    for (const f of ['etc/systemd/system/sleutel-update.service', 'etc/systemd/system/sleutel-update.timer', 'etc/sleutel/update.env', 'usr/local/sbin/sleutel-update', `${UPDATE}/installed`]) assert.ok(!fs.existsSync(path.join(fresh.root, f)), f);
    assert.deepEqual(systemctl(fresh), []);
    assert.doesNotMatch(r.out, /auto-update/);
    // On a server that has them, --page leaves them as they are: what runs beside the page is still what it was.
    const keep = f => fs.readFileSync(path.join(w.root, f), 'utf8'), files = ['etc/systemd/system/sleutel-update.service', 'etc/systemd/system/sleutel-update.timer', 'etc/sleutel/update.env', 'usr/local/sbin/sleutel-update'];
    const before = files.map(keep), installed = installedOf(w), n = other(w).length;
    fs.appendFileSync(path.join(c.dir, 'web', 'app', 'core', 'icons.js'), '\n// a new page\n'); c.git('commit', '--quiet', '-am', 'a new page');
    r = await w.install(['--page'], { from: c.dir });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(files.map(keep), before);
    assert.equal(installedOf(w), installed);
    assert.equal(other(w).length, n);
    assert.equal(versionJson(w).commit, c.git('rev-parse', 'HEAD'));
    assert.equal(versionJson(w).app, pageVersion(r));
  } finally { c.remove(); fresh.remove(); }
});

test('an update.sh that bash cannot read is not put in place: the sleutel-update from before stays, and the timer goes on running it', async () => {
  const copy = changedRepo(), updater = updaterOf(w), fresh = world();
  try {
    const before = fs.readFileSync(updater, 'utf8');
    fs.writeFileSync(path.join(copy, 'update.sh'), before.replace('set -euo pipefail\n', 'set -euo pipefail\nfi\n'), { mode: 0o755 });
    const n = other(w).length;
    let r = await w.install([], { from: copy });
    assert.equal(r.code, 0, r.out);
    assert.match(lastLine(r), /^Done\./, 'Sleutel itself works');
    assert.match(r.out, /^!! auto-update: \S*\/usr\/local\/sbin\/sleutel-update was not replaced \(bash cannot read the update\.sh of this version\); the one from before stays and goes on updating this server\.$/m);
    assert.equal(fs.readFileSync(updater, 'utf8'), before);
    assert.equal(fs.statSync(updater).mode & 0o777, 0o755);
    assert.deepEqual(fs.readdirSync(path.dirname(updater)).filter(f => /sleutel-update/.test(f)), ['sleutel-update'], 'no temporary file is left');
    assert.match(r.out, /^auto-update: every (hour|day)/m);
    assert.deepEqual(other(w).slice(n).filter(l => l.startsWith('systemctl ')).slice(-2), ['systemctl daemon-reload', 'systemctl enable --now sleutel-update.timer'], 'the timer is set as before');
    // A first install with such an update.sh has no sleutel-update to keep: it sets nothing up, and says so.
    r = await fresh.install(['aud-1'], { from: copy });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^!! auto-update: \S*\/usr\/local\/sbin\/sleutel-update was not put in place \(bash cannot read the update\.sh of this version\), so the automatic updates were not set up\. To update: sleutel-update, or git pull and bash install\.sh\.$/m);
    assert.ok(!fs.existsSync(updaterOf(fresh)));
    assert.deepEqual(systemctl(fresh).filter(l => /sleutel-update/.test(l)), []);
    assert.match(lastLine(r), /^Done\./);
  } finally { fs.rmSync(copy, { recursive: true, force: true }); fresh.remove(); }
});

test('a run of install.sh by hand chose what runs: a way back that sleutel-update left unfinished is not done after it; a run by sleutel-update keeps it', async () => {
  const back = path.join(w.root, UPDATE, 'back'), line = `${'a'.repeat(40)} 0 ${'b'.repeat(40)}\n`;
  fs.mkdirSync(path.dirname(back), { recursive: true });
  fs.writeFileSync(back, line);
  let r = await w.install([], { env: { SLEUTEL_UPDATE_HELD: '1' } });
  assert.equal(r.code, 0, r.out);
  assert.equal(fs.readFileSync(back, 'utf8'), line, 'sleutel-update runs install.sh on that way back itself');
  r = await w.install([]);
  assert.equal(r.code, 0, r.out);
  assert.ok(!fs.existsSync(back));
});

test('a change of index.html alone (where the CSS of the page is) gives the page a new version, so a page that is open hears of it', async () => {
  const copy = changedRepo();
  try {
    let r = await w.install(['--page'], { from: copy });
    assert.equal(r.code, 0, r.out);
    const v1 = pageVersion(r);
    r = await w.install(['--page'], { from: copy });
    assert.equal(pageVersion(r), v1, 'the same page keeps its version');
    const index = path.join(copy, 'index.html'), html = fs.readFileSync(index, 'utf8');
    assert.ok(html.includes('/* ==== version ==== */'));
    fs.writeFileSync(index, html.replace('/* ==== version ==== */', '/* ==== version ==== */\n.ver-note{letter-spacing:.01em}'));
    r = await w.install(['--page'], { from: copy });
    assert.equal(r.code, 0, r.out);
    const v2 = pageVersion(r);
    assert.notEqual(v2, v1);
    assert.equal(versionJson(w).app, v2);
    assert.ok(fs.existsSync(path.join(w.site, 'app', v2, 'main.js')));
    assert.match(fs.readFileSync(path.join(w.site, 'index.html'), 'utf8'), new RegExp(`src="/app/${v2}/main\\.js"`));
    assert.match(fs.readFileSync(path.join(w.site, 'index.html'), 'utf8'), /\.ver-note\{letter-spacing:\.01em\}/);
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
});

test('a page that does not load the scripts is refused before its scripts are copied: no folder of it stays behind', async () => {
  const copy = changedRepo();
  try {
    fs.writeFileSync(path.join(copy, 'index.html'), '<!doctype html><title>old page</title><script>/* one big script */</script>');
    const before = fs.readdirSync(path.join(w.site, 'app')).sort(), version = fs.readFileSync(path.join(w.site, 'version.json'), 'utf8');
    const r = await w.install(['--page'], { from: copy });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /The page does not load \/app\/main\.js: .* The old page was left in place\./);
    assert.deepEqual(fs.readdirSync(path.join(w.site, 'app')).sort(), before);
    assert.equal(fs.readFileSync(path.join(w.site, 'version.json'), 'utf8'), version, 'version.json still names the page that is there');
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
});

/* ---------------- the limits of the site's key per person (README: Claude included) ---------------- */
// The API reads the file of limits from a folder of /etc/sleutel that is mounted read-only (an editor that saves by
// renaming would leave a mounted file at its old version). Every run gives the file its owner, group and mode again, so
// that the API (user 1000) can read it; the text is the owner's and is never touched.
const ROOT_RUN = process.getuid() === 0;      // as another user the tests stub chown and install's -o and -g: only the modes tell then
const limitsSetting = w => envOf(w, 'sleutel_api').filter(e => e.startsWith('SITE_ANTHROPIC_LIMITS_FILE='));

test('the API reads the limits from /etc/sleutel/owner, and a second run keeps the file, gives it group 1000 and mode 640 again and passes the setting once', async () => {
  const fresh = world();
  try {
    let r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    const dir = path.join(fresh.etc, 'owner'), file = path.join(dir, 'limits');
    assert.equal(fs.statSync(dir).mode & 0o777, 0o750);
    const example = fs.readFileSync(file, 'utf8');
    assert.deepEqual(example.split('\n').filter(l => l.trim() && !/^\s*#/.test(l)), [], 'the example is comments only: nobody has a limit of their own yet');
    assert.match(example, /owner@example\.test = none/); assert.match(example, /friend@example\.test = 5/);
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    if (ROOT_RUN) { assert.deepEqual([fs.statSync(dir).uid, fs.statSync(dir).gid, fs.statSync(file).uid, fs.statSync(file).gid], [0, 1000, 0, 1000]); }
    const api = fresh.state().containers.sleutel_api;
    assert.ok(api.volumes.includes(`${dir}:/owner:ro`), api.volumes.join(' '));
    assert.deepEqual(limitsSetting(fresh), ['SITE_ANTHROPIC_LIMITS_FILE=/owner/limits']);
    // The owner writes the file, and an editor saves it readable for root alone.
    fs.writeFileSync(file, 'friend@example.test = 5\n'); fs.chmodSync(file, 0o600); if (ROOT_RUN) fs.chownSync(file, 0, 0);
    r = await fresh.install([]);
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.readFileSync(file, 'utf8'), 'friend@example.test = 5\n', 'the text is never written over');
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);
    if (ROOT_RUN) assert.equal(fs.statSync(file).gid, 1000);
    assert.deepEqual(limitsSetting(fresh), ['SITE_ANTHROPIC_LIMITS_FILE=/owner/limits'], 'passed once, not also as a setting kept from the container');
    assert.doesNotMatch(/^kept from .*$/m.exec(r.out) ? /^kept from .*$/m.exec(r.out)[0] : '', /SITE_ANTHROPIC_LIMITS_FILE/);
    assert.ok(fresh.state().containers.sleutel_api.volumes.includes(`${dir}:/owner:ro`));
    // A file the owner took away is put back as the example on the next run.
    fs.rmSync(file); r = await fresh.install([]);
    assert.equal(r.code, 0, r.out); assert.equal(fs.readFileSync(file, 'utf8'), example);
  } finally { fresh.remove(); }
});

test('a limits file that is a link is left as it is', async () => {
  const fresh = world();
  try {
    let r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    const file = path.join(fresh.etc, 'owner', 'limits'), target = path.join(fresh.dir, 'limits-elsewhere');
    fs.writeFileSync(target, 'friend@example.test = 5\n', { mode: 0o600 }); fs.chmodSync(target, 0o600);
    fs.rmSync(file); fs.symlinkSync(target, file);
    r = await fresh.install([]);
    assert.equal(r.code, 0, r.out);
    assert.ok(fs.lstatSync(file).isSymbolicLink(), 'still a link');
    assert.equal(fs.statSync(target).mode & 0o777, 0o600, 'what it leads to was not changed');
    assert.equal(fs.readFileSync(target, 'utf8'), 'friend@example.test = 5\n');
    assert.equal(r.out.split('\n').filter(l => /limits .*is a link/.test(l)).length, 1, 'said once:\n' + r.out);
  } finally { fresh.remove(); }
});

test('with a hand-made /anthropic/ location the closing line says that Claude is not counted and not limited', async () => {
  const fresh = world();
  try {
    let r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    const NOTE = 'not counted and not limited: take it out to count and limit Claude (README: Claude included)';
    assert.ok(!r.out.includes(NOTE), 'nothing to say without the block');
    const vhost = fs.readFileSync(fresh.conf, 'utf8');
    fs.writeFileSync(fresh.conf, vhost.replace('    location /api/ {', '    location /anthropic/ {\n        proxy_pass https://api.anthropic.com/;\n    }\n    location /api/ {'));
    r = await fresh.install([]);
    assert.equal(r.code, 0, r.out);
    const lines = r.out.split('\n'), at = lines.findIndex(l => /^ {2}Claude: included through the hand-made \/anthropic\/ route/.test(l));
    assert.ok(at > -1, r.out);
    assert.equal(lines[at + 1].trim(), NOTE);
  } finally { fresh.remove(); }
});

/* ---------------- the nightly copy of the data (README: Nightly copy of the data) ---------------- */
// The API copies its data folder once a night into a volume of its own, mounted at /backups. install.sh makes the volume
// and passes BACKUP_DIR on every run; the owner turns the copies off (BACKUP_KEEP=0) or moves them (BACKUP_HOUR) in
// /etc/sleutel/api.env, which the run keeps.
const backupSetting = w => envOf(w, 'sleutel_api').filter(e => e.startsWith('BACKUP_DIR='));
const keptLine = r => (/^kept from .*$/m.exec(r.out) || [''])[0];
const newestCopy = w => fs.readdirSync(w.backups).filter(d => /^sleutel-\d+-\d+$/.test(d)).sort().pop();

test('the API gets a volume for the nightly copies at /backups, and a second run on a running server neither makes it twice nor passes BACKUP_DIR twice', async () => {
  const fresh = world();
  try {
    let r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(fresh.state().volumes.filter(v => v === 'sleutel_backups'), ['sleutel_backups']);
    const api = fresh.state().containers.sleutel_api;
    assert.ok(api.volumes.includes('sleutel_backups:/backups'), api.volumes.join(' '));
    assert.ok(api.volumes.includes('sleutel_data:/data'), 'the data stays where it was');
    assert.deepEqual(backupSetting(fresh), ['BACKUP_DIR=/backups']);
    r = await fresh.install([]);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(fresh.state().volumes.filter(v => v === 'sleutel_backups'), ['sleutel_backups'], 'made once');
    assert.equal(fresh.state().containers.sleutel_api.volumes.filter(v => v === 'sleutel_backups:/backups').length, 1);
    assert.deepEqual(backupSetting(fresh), ['BACKUP_DIR=/backups']);
    assert.doesNotMatch(keptLine(r), /BACKUP_DIR/, 'not also kept from the container: ' + keptLine(r));
    const settings = fs.readFileSync(path.join(fresh.backups, newestCopy(fresh), 'api.env'), 'utf8');
    assert.doesNotMatch(settings, /^BACKUP_DIR=/m, 'the run passes it itself');
    // The update's own copy of the data is of sleutel_data alone, never of the nightly copies.
    const tar = lines(r).find(l => /--entrypoint tar/.test(l));
    assert.ok(tar && !/sleutel_backups/.test(tar), tar);
  } finally { fresh.remove(); }
});

test('BACKUP_KEEP=0 in api.env is kept', async () => {
  const fresh = world();
  try {
    let r = await fresh.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    fs.writeFileSync(path.join(fresh.etc, 'api.env'), 'BACKUP_KEEP=0\nBACKUP_HOUR=4\n');
    for (let run = 0; run < 2; run++) {
      r = await fresh.install([]);
      assert.equal(r.code, 0, r.out);
      const env = envOf(fresh, 'sleutel_api');
      assert.deepEqual(env.filter(e => /^BACKUP_/.test(e)).sort(), ['BACKUP_DIR=/backups', 'BACKUP_HOUR=4', 'BACKUP_KEEP=0'], 'run ' + (run + 1));
    }
  } finally { fresh.remove(); }
});
