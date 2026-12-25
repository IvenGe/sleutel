'use strict';
// update.sh, the updater that keeps a server up to date with GitHub, run on a pretend server: a scratch folder that
// stands for its disk (SLEUTEL_TEST_ROOT, as for install.sh), with a pretend GitHub next to it, a bare git repository
// that the updater reaches by its path. Git runs for real; the network is never used.
// The install.sh of the versions on that pretend GitHub is a stand-in made here (STAND_IN): it writes down how it was
// run and what it saw, writes down the version it installed the way install.sh does, and then says "Done." or fails
// as the file "behaviour" of its version says. So no test here runs the real install.sh or Docker.
//   node --test test/install/update.test.js
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { spawn, spawnSync } = require('child_process');
const { REPO, sleep } = require('./lib');

const UPDATER = path.join(REPO, 'update.sh');
const LOCK = 'run/sleutel-update.lock', UPD = 'var/lib/sleutel/update';

// behaviour (web/behaviour when that is there, for a version that changes only the page): slow (waits half a
// minute first), ok (installs and says Done.), quiet (the same, but does not write down what it installed), fail-early
// (stops before it installs anything, as when an image does not build), fail-check (installs, then a check fails:
// that version runs now), no-done (ends with status 0, but its last line is not "Done."). Besides, an install of a
// version hangs while the file <FAKE_INSTALLS>.hang-<its commit> is there (see hang()), and fails early once the file
// <FAKE_INSTALLS>.breaks-<its commit> is there (see breaks()), whatever its behaviour.
const STAND_IN = `#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT=\${SLEUTEL_TEST_ROOT:-}
commit=$(git -C "$HERE" rev-parse HEAD)
if flock -n "$ROOT/${LOCK}" true; then lock=free; else lock=held; fi
printf '{"commit":"%s","args":"%s","held":"%s","lock":"%s"}\\n' "$commit" "$*" "\${SLEUTEL_UPDATE_HELD:-}" "$lock" >> "$FAKE_INSTALLS"
[ ! -e "$FAKE_INSTALLS.hang-$commit" ] || sleep 30
b=$(cat "$HERE/web/behaviour" 2>/dev/null || cat "$HERE/behaviour")
[ ! -e "$FAKE_INSTALLS.breaks-$commit" ] || b=fail-early
echo "stand-in install.sh of $commit: $b"
[ "$b" != slow ] || sleep 30
if [ "$b" = fail-early ]; then
  for i in 1 2 3 4 5 6; do echo "building, step $i"; done
  echo "The image sleutel-api could not be built. Nothing was changed: what ran before this run still runs."
  exit 1
fi
mkdir -p "$ROOT/${UPD}"
[ "$b" = quiet ] || echo "$commit" > "$ROOT/${UPD}/installed"
case "$b" in
  ok|quiet) echo "Done. Open https://sleutel.schreiffaut.be" ;;
  fail-check) echo "  FAILED  health: the API does not answer through nginx"; echo "FAILED: 1 of the checks above did not pass (the lines that say FAILED). What was installed stays in place."; exit 1 ;;
  no-done) echo "  ok      page"; echo "that was all" ;;
esac
`;

// A stand-in for docker: the real one is never reached. docker exec sleutel_api sh -c <script> runs that script here, with
// DATA_DIR the pretend data folder of sleutel_api (<dir>/data), while the file <dir>/docker-up is there; else it answers
// as Docker does when there is no such container (a server whose API is down, or that runs no Docker at all). Any other
// call ends with 99, so that a change in update.sh cannot pass unnoticed. Every call is written to <dir>/docker.log.
const DOCKER = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_DOCKER/docker.log"
if [ "$1" = exec ] && [ "$2" = sleutel_api ] && [ "$3" = sh ] && [ "$4" = -c ] && [ $# = 5 ]; then
  [ -e "$FAKE_DOCKER/docker-up" ] || { echo "Error response from daemon: No such container: sleutel_api" >&2; exit 1; }
  DATA_DIR="$FAKE_DOCKER/data" exec sh -c "$5"
fi
echo "fake docker: a call this stand-in does not know: docker $*" >&2
exit 99
`;

const worlds = [];
afterEach(() => { while (worlds.length) worlds.pop().remove(); });

// A server with Sleutel on it, and GitHub with one version. installed: that version is what runs (as after
// "bash install.sh" by hand in a checkout of it); without it nothing is known about what runs. settings: the lines
// of /etc/sleutel/update.env beyond REMOTE, BRANCH, INSTALL_ARGS=--no-dev and HTML (null leaves the file out).
function server({ installed = true, settings = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-update-'));
  const root = path.join(dir, 'root'), github = path.join(dir, 'github.git'), work = path.join(dir, 'work'), html = path.join(dir, 'html'), bin = path.join(dir, 'bin');
  const gnupg = path.join(dir, 'gnupg'), installs = path.join(dir, 'installs.log'), gitconfig = path.join(dir, 'gitconfig');
  for (const d of [root, bin, path.join(html, 'sleutel'), path.join(root, 'etc', 'sleutel')]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(gnupg, { mode: 0o700 });
  fs.writeFileSync(installs, '');
  fs.writeFileSync(gitconfig, '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[advice]\n\tdetachedHead = false\n');
  if (process.getuid() !== 0) fs.writeFileSync(path.join(bin, 'id'), '#!/bin/sh\necho 0\n', { mode: 0o755 });      // the updater is for root; someone else may still run its tests
  fs.writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, SLEUTEL_TEST_ROOT: root, FAKE_INSTALLS: installs, FAKE_DOCKER: dir,
    GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1', GNUPGHOME: gnupg, TZ: 'UTC' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'SLEUTEL_UPDATE_HELD']) delete env[k];
  const git = (args, cwd = work) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git(['init', '--quiet', '--bare', '-b', 'main', github], dir);
  git(['clone', '--quiet', github, work], dir);

  const w = {
    dir, root, github, work, html, upd: path.join(root, UPD), env, git,
    // A new version on GitHub: the files given (path -> content; null removes it), committed and pushed. signer: the
    // commit is signed with that key of the pretend server's GnuPG (signingKey()).
    push(files = {}, message = 'a change', { signer } = {}) {
      for (const [f, content] of Object.entries(files)) {
        const p = path.join(work, f);
        if (content === null) fs.rmSync(p, { force: true });
        else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, { mode: f.endsWith('.sh') ? 0o755 : 0o644 }); }
      }
      git(['add', '-A']); git([...(signer ? ['-c', 'user.signingkey=' + signer, 'commit', '-S'] : ['commit']), '--quiet', '--allow-empty', '-m', message]); git(['push', '--quiet', '--force', 'origin', 'HEAD:main']);
      return git(['rev-parse', 'HEAD']);
    },
    // A key that signs commits, in the GnuPG of root on the pretend server (whose keys git verify-commit uses).
    signingKey() {
      const r = spawnSync('gpg', ['--batch', '--passphrase', '', '--quick-gen-key', 'Release Signer <signer@example.com>', 'ed25519', 'sign', 'never'], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return 'signer@example.com';
    },
    // The running API as the updater can ask it (DOCKER): { paired: n } (it counts n paired devices), 'old' (an API from
    // before paired devices: no paired folder), 'unreadable' (a paired folder without its count) or 'down'.
    api(state) {
      const data = path.join(dir, 'data');
      fs.rmSync(data, { recursive: true, force: true }); fs.rmSync(path.join(dir, 'docker-up'), { force: true });
      if (state === 'down') return;
      fs.writeFileSync(path.join(dir, 'docker-up'), '');
      fs.mkdirSync(path.join(data, 'users'), { recursive: true });
      if (state === 'old') return;
      fs.mkdirSync(path.join(data, 'paired'));
      if (state !== 'unreadable') fs.writeFileSync(path.join(data, 'paired', 'count'), state.paired + '\n');
    },
    dockerCalls: () => { try { return fs.readFileSync(path.join(dir, 'docker.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } },
    paired: () => { try { return fs.readFileSync(path.join(w.upd, 'paired'), 'utf8'); } catch { return null; } },
    settings(lines) {
      const all = { REMOTE: github, BRANCH: 'main', INSTALL_ARGS: '--no-dev', HTML: html, ...lines };
      fs.writeFileSync(path.join(root, 'etc', 'sleutel', 'update.env'), Object.entries(all).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}\n`).join(''), { mode: 0o644 });
    },
    run(args = [], more = {}) {
      const r = spawnSync('bash', [UPDATER, ...args], { env: { ...env, ...more }, encoding: 'utf8', timeout: 60000 });
      return { code: r.status, out: r.stdout + r.stderr };
    },
    // A run in the background, as the timer starts one; stop(signal) sends the signal to all of it (the run,
    // install.sh and what that started), as systemd and Ctrl-C do, and gives how it ended.
    start() {
      const child = spawn('bash', [UPDATER], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
      const ended = new Promise(r => child.on('close', (c, sig) => r(c ?? sig)));
      return { out: () => out, stop: async signal => { process.kill(-child.pid, signal); return ended; } };
    },
    // While it is on, an install of that version hangs (see STAND_IN).
    hang(commit, on = true) { const f = `${installs}.hang-${commit}`; if (on) fs.writeFileSync(f, ''); else fs.rmSync(f, { force: true }); },
    // From now on an install of that version fails early, as when the server no longer builds it.
    breaks(commit) { fs.writeFileSync(`${installs}.breaks-${commit}`, ''); },
    // How install.sh was run, one entry per run: { commit, args, held (SLEUTEL_UPDATE_HELD), lock (free/held) }.
    installs: () => fs.readFileSync(installs, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)),
    installed: () => { try { return fs.readFileSync(path.join(w.upd, 'installed'), 'utf8').trim(); } catch { return null; } },
    failed: () => { try { return fs.readFileSync(path.join(w.upd, 'failed'), 'utf8').trim(); } catch { return null; } },
    // The status the last run wrote. It is valid JSON every time, and the page gets the same file (mode 644);
    // page: false when the run cannot know where the page is.
    status({ page = true } = {}) {
      const own = fs.readFileSync(path.join(w.upd, 'status.json'), 'utf8'), s = JSON.parse(own);
      assert.deepEqual(Object.keys(s).sort(), ['auto', 'branch', 'checkedAt', 'failed', 'installed', 'latest', 'message', 'remote', 'result', 'updatedAt', 'when'].sort());
      if (!page) return s;
      const copy = path.join(html, 'sleutel', 'update.json');
      assert.equal(fs.readFileSync(copy, 'utf8'), own, 'the page gets the status as it is');
      assert.equal(fs.statSync(copy).mode & 0o777, 0o644);
      return s;
    },
    logs: () => { try { return fs.readdirSync(path.join(w.upd, 'runs')).sort(); } catch { return []; } },
    exists: p => fs.existsSync(path.join(root, p)),
    remove() { spawnSync('gpgconf', ['--kill', 'gpg-agent'], { env }); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  w.first = w.push({ 'install.sh': STAND_IN, behaviour: 'ok\n', 'index.html': '<script type="module" src="/app/main.js"></script>\n',
    'web/app/main.js': 'export const v = 1;\n', 'api/server.js': '// api 1\n', 'README.md': '# Sleutel\n' }, 'the first version');
  if (settings !== null) w.settings(settings);
  if (installed) { fs.mkdirSync(w.upd, { recursive: true }); fs.writeFileSync(path.join(w.upd, 'installed'), w.first + '\n'); }
  worlds.push(w);
  return w;
}

/* ---------------- updates that work ---------------- */

test('a first run on a server where nothing is known of what runs makes its own clone and installs the newest version', async () => {
  const w = server({ installed: false });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), [{ commit: w.first, args: '--no-dev', held: '1', lock: 'held' }], 'install.sh of that version, with INSTALL_ARGS, run while the lock stays taken');
  assert.equal(w.installed(), w.first);
  assert.equal(w.git(['rev-parse', 'HEAD'], path.join(w.upd, 'src')), w.first, 'the clone is the updater\'s own');
  const s = w.status();
  assert.equal(s.result, 'updated');
  assert.equal(s.installed, w.first); assert.equal(s.latest, w.first);
  assert.equal(s.auto, true); assert.equal(s.when, 'hourly'); assert.equal(s.branch, 'main'); assert.equal(s.remote, w.github);
  assert.equal(s.updatedAt, s.checkedAt);
  assert.equal(s.failed, null);
  assert.match(s.message, new RegExp(`Installed ${w.first.slice(0, 7)}`));
  assert.match(r.out, /Installed /);
});

test('a run when nothing is new installs nothing and says it is up to date', async () => {
  const w = server();
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), []);
  const s = w.status();
  assert.equal(s.result, 'up-to-date');
  assert.equal(s.installed, w.first); assert.equal(s.latest, w.first);
  assert.equal(s.updatedAt, null, 'nothing was updated yet');
  assert.match(s.message, /Up to date/);
  assert.match(r.out, /Up to date/);
  assert.deepEqual(w.run().code, 0);
  assert.deepEqual(w.installs(), [], 'and again');
});

test('a new version is installed with the options of INSTALL_ARGS, and the next run finds it up to date', async () => {
  const w = server({ settings: { INSTALL_ARGS: '--no-dev' } });
  const next = w.push({ 'api/server.js': '// api 2\n', 'web/app/main.js': 'export const v = 2;\n' });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), [{ commit: next, args: '--no-dev', held: '1', lock: 'held' }]);
  assert.equal(w.installed(), next);
  const s = w.status();
  assert.equal(s.result, 'updated');
  assert.equal(s.installed, next); assert.equal(s.latest, next);
  assert.match(s.message, new RegExp(`from ${w.first.slice(0, 7)} to ${next.slice(0, 7)}`));
  assert.ok(s.updatedAt);
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'up-to-date');
  assert.equal(w.status().updatedAt, s.updatedAt, 'the time of the last update stays');
  assert.equal(w.installs().length, 1);
});

test('a version that changes only the page is installed with --page; one that also changes api/ gets a full install', async () => {
  const w = server();
  const page = w.push({ 'web/app/main.js': 'export const v = 2;\n', 'index.html': '<script type="module" src="/app/main.js"></script><!-- 2 -->\n' });
  assert.equal(w.run().code, 0);
  const both = w.push({ 'web/app/main.js': 'export const v = 3;\n', 'api/server.js': '// api 3\n' });
  assert.equal(w.run().code, 0);
  const moved = w.push({ 'api/server.js': null, 'web/app/server.js': '// api 3\n' }, 'a file moved from api/ to web/');
  assert.equal(w.run().code, 0);
  const readme = w.push({ 'README.md': '# Sleutel\nmore\n' });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[page, '--page'], [both, '--no-dev'], [moved, '--no-dev'], [readme, '--no-dev']]);
  assert.equal(w.installed(), readme);
});

test('a version that changes only the Sleutel clients (clients/) installs nothing on the server and is written down as what runs', async () => {
  const w = server();
  w.api({ paired: 0 });
  const client = w.push({ 'clients/desktop/cmd/sleutel-client/main.go': 'package main\n', 'clients/README.md': '# clients\n' }, 'the client only');
  const c = w.run(['--check']);
  assert.equal(c.code, 0, c.out);
  assert.match(w.status().message, /changes only the Sleutel clients/);
  assert.equal(w.installed(), w.first, '--check writes nothing down');
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), [], 'install.sh did not run: no image was built and no container replaced');
  assert.equal(w.installed(), client, 'what runs is that version now: the next diff starts there');
  const s = w.status();
  assert.equal(s.result, 'updated');
  assert.match(s.message, new RegExp(`from ${w.first.slice(0, 7)} to ${client.slice(0, 7)}: only the Sleutel clients changed \\(clients/\\), which this server does not run, so nothing was installed`));
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'up-to-date');
  // The client version the API names (clients/VERSION), or anything beside clients/, is installed as before.
  const version = w.push({ 'clients/VERSION': '0.1.0\n' });
  assert.equal(w.run().code, 0);
  const mixed = w.push({ 'clients/desktop/x.go': 'package x\n', 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[version, '--no-dev'], [mixed, '--no-dev']]);
});

test('without INSTALL_ARGS a full install is install.sh without options, and a server without update.env uses GitHub\'s main', async () => {
  const w = server({ settings: { INSTALL_ARGS: null } });
  const next = w.push({ 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[next, '']]);
  fs.rmSync(path.join(w.root, 'etc', 'sleutel', 'update.env'));
  const r = w.run(['--check']);
  assert.match(r.out, /github\.com\/IvenGe\/sleutel\.git/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(w.upd, 'status.json'), 'utf8')).remote, 'https://github.com/IvenGe/sleutel.git');
});

test('when install.sh does not write down what it installed, the updater does', async () => {
  const w = server();
  const next = w.push({ behaviour: 'quiet\n', 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.equal(w.installed(), next);
  assert.equal(w.status().result, 'updated');
});

/* ---------------- updates that fail ---------------- */

test('a version whose install fails is written down, the version before is installed again, and the status says both', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-early\n', 'api/server.js': '// api 2\n' }, 'a version that does not build');
  const r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args, i.held]), [[bad, '--no-dev', '1'], [w.first, '--no-dev', '1']], 'the version before, installed the same way');
  assert.equal(w.failed(), bad);
  assert.equal(w.installed(), w.first);
  const s = w.status();
  assert.equal(s.result, 'failed');
  assert.equal(s.failed, bad); assert.equal(s.installed, w.first); assert.equal(s.latest, bad);
  assert.equal(s.updatedAt, null);
  assert.match(s.message, new RegExp(`update to ${bad.slice(0, 7)} \\(everything\\) failed`));
  assert.match(s.message, new RegExp(`${w.first.slice(0, 7)}, was installed again and runs`));
  assert.match(s.message, /exit status 1/);
  assert.match(s.message, /building, step 4\nbuilding, step 5\nbuilding, step 6\nThe image sleutel-api could not be built/, 'the last lines install.sh said');
  assert.doesNotMatch(s.message, /building, step 2/, 'only its last 5 lines');
  assert.match(r.out, /failed/);
  assert.equal(r.out.split('The image sleutel-api could not be built').length, 2, 'whoever runs it reads the last lines of install.sh once');

  // The next run does not try it again ...
  const again = w.run();
  assert.equal(again.code, 0, again.out);
  assert.equal(w.installs().length, 2);
  assert.equal(w.status().result, 'skipped');
  assert.equal(w.status().failed, bad);
  assert.match(w.status().message, /not tried again/);
  // ... but a newer version is installed, and what failed is then behind.
  const fixed = w.push({ behaviour: 'ok\n' }, 'the fix');
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().slice(2).map(i => i.commit), [fixed]);
  assert.equal(w.installed(), fixed);
  assert.equal(w.status().result, 'updated');
  assert.equal(w.status().failed, null);
});

test('a version that fails a check after it was installed, or that does not end with Done., counts as failed too', async () => {
  for (const behaviour of ['fail-check', 'no-done']) {
    const w = server();
    const bad = w.push({ 'web/behaviour': behaviour + '\n', 'web/app/main.js': 'export const v = 2;\n' });
    const r = w.run();
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[bad, '--page'], [w.first, '--page']], `${behaviour}: the version before is installed again, the same way`);
    assert.equal(w.installed(), w.first, `${behaviour}: the version before runs again`);
    const s = w.status();
    assert.equal(s.result, 'failed');
    assert.match(s.message, behaviour === 'no-done' ? /did not end with "Done\."/ : /FAILED: 1 of the checks above/);
  }
});

test('a failed version that was installed by hand later, or that what runs follows from, is no longer named in the status', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-early\n' });
  assert.equal(w.run().code, 1);
  assert.equal(w.status().failed, bad);
  // The owner fixed what was wrong on the server and ran install.sh by hand in a checkout of that version.
  fs.writeFileSync(path.join(w.upd, 'installed'), bad + '\n');
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'up-to-date');
  assert.equal(w.status().failed, null);
  assert.equal(w.failed(), null);
  assert.equal(w.installs().length, 2);
});

test('when putting the version before back fails as well, the status says so', async () => {
  const w = server();
  // What runs was installed by hand from a version whose install.sh no longer works; the next one fails too.
  const broken = w.push({ behaviour: 'fail-early\n' }, 'broken from here on');
  fs.writeFileSync(path.join(w.upd, 'installed'), broken + '\n');
  const worse = w.push({ 'api/server.js': '// api 3\n' }, 'still broken');
  const r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [worse, broken]);
  assert.equal(w.installed(), broken, 'what install.sh wrote down last stays');
  const s = w.status();
  assert.equal(s.result, 'failed');
  assert.equal(s.failed, worse);
  assert.match(s.message, new RegExp(`version before, ${broken.slice(0, 7)}, again failed too \\(install.sh stopped with exit status 1\\): run bash install.sh by hand`));
  assert.match(s.message, /What install.sh said last:\n(.*\n){4}The image sleutel-api could not be built.*\nWhat install.sh said last when the version before was installed again:\n(.*\n){4}The image sleutel-api/);
});

test('when nothing was known of what ran before, a failed install has no version to put back and says so', async () => {
  const w = server({ installed: false });
  w.push({ behaviour: 'fail-early\n' });
  const r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.equal(w.installs().length, 1);
  assert.equal(w.installed(), null);
  assert.match(w.status().message, /no version to put back/);
});

test('a run that is stopped while install.sh runs (Ctrl-C, or the timer is stopped) leaves a status that says so', async () => {
  const w = server();
  w.push({ behaviour: 'slow\n', 'api/server.js': '// api 2\n' });
  const child = spawn('bash', [UPDATER], { env: w.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 200 && !w.installs().length; i++) await sleep(50);
  assert.equal(w.installs().length, 1, out);
  process.kill(-child.pid, 'SIGTERM');      // the whole group, as systemd and Ctrl-C do
  const code = await new Promise(r => child.on('close', (c, sig) => r(c ?? sig)));
  assert.equal(code, 143, out);
  const s = w.status();
  assert.equal(s.result, 'error');
  assert.match(s.message, /stopped before it was done \(exit status 143\)/);
  assert.equal(s.failed, null, 'a version whose install was stopped is not taken for one that failed');
  assert.equal(w.installed(), w.first);
  assert.equal(spawnSync('flock', ['-n', path.join(w.root, LOCK), 'true']).status, 0, 'the lock is free again');
});

/* ---------------- what is refused ---------------- */

test('after a force push that rewrote the history on GitHub nothing is installed, and the status says why', async () => {
  const w = server();
  w.git(['commit', '--quiet', '--amend', '-m', 'the first version, rewritten']);
  w.git(['push', '--quiet', '--force', 'origin', 'HEAD:main']);
  const rewritten = w.git(['rev-parse', 'HEAD']);
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), []);
  assert.equal(w.installed(), w.first);
  const s = w.status();
  assert.equal(s.result, 'refused');
  assert.equal(s.latest, rewritten); assert.equal(s.installed, w.first);
  assert.match(s.message, /history on GitHub was rewritten/);
  assert.match(s.message, /bash install\.sh by hand/);
});

test('when main was set back on GitHub to a version before the one that runs, nothing is installed and the status says so', async () => {
  const w = server();
  const next = w.push({ 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.equal(w.installed(), next);
  w.git(['push', '--quiet', '--force', 'origin', `${w.first}:main`]);
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [next]);
  const s = w.status();
  assert.equal(s.result, 'refused');
  assert.equal(s.latest, w.first); assert.equal(s.installed, next);
  assert.match(s.message, new RegExp(`main was set back on GitHub to ${w.first.slice(0, 7)}, a version before the one that runs \\(${next.slice(0, 7)}\\)`));
  assert.match(s.message, /bash install\.sh by hand/);
});

test('an installed version that is not on GitHub (a commit of the checkout on the server alone) is refused', async () => {
  const w = server();
  w.push({ 'api/server.js': '// api 2\n' });
  fs.writeFileSync(path.join(w.upd, 'installed'), 'f'.repeat(40) + '+local\n');
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), []);
  const s = w.status();
  assert.equal(s.result, 'refused');
  assert.equal(s.installed, 'f'.repeat(40) + '+local');
  assert.match(s.message, /is not on main/);
});

test('a version with local changes on top counts as that version: up to date when GitHub has nothing newer, a full install when it has', async () => {
  const w = server();
  fs.writeFileSync(path.join(w.upd, 'installed'), w.first + '+local\n');
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'up-to-date');
  assert.match(w.status().message, /local changes/);
  const page = w.push({ 'web/app/main.js': 'export const v = 2;\n' });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[page, '--no-dev']], 'what changed beside the page is not known, so everything is installed');
});

test('with VERIFY=1 a version without a signature that git accepts is refused', async () => {
  const w = server({ settings: { VERIFY: 1 } });
  const next = w.push({ 'api/server.js': '// api 2\n' });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), []);
  assert.equal(w.installed(), w.first);
  const s = w.status();
  assert.equal(s.result, 'refused'); assert.equal(s.latest, next);
  assert.match(s.message, /signature/);
});

test('a GitHub that cannot be reached gives the status error, and nothing changes', async () => {
  const w = server({ installed: false, settings: { REMOTE: path.join(os.tmpdir(), 'sleutel-update-nowhere', 'github.git') } });
  let r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.equal(w.status().result, 'error');
  assert.match(w.status().message, /could not be reached/);
  assert.ok(!w.exists(`${UPD}/src`) && !w.exists(`${UPD}/src.new`), 'no half clone stays behind');
  assert.deepEqual(w.installs(), []);

  // A server whose clone was made already.
  const v = server();
  assert.equal(v.run().code, 0);
  const next = v.push({ 'api/server.js': '// api 2\n' });
  fs.renameSync(v.github, v.github + '.away');
  r = v.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(v.installs(), []);
  assert.equal(v.installed(), v.first);
  assert.equal(v.status().result, 'error');
  assert.equal(v.status().installed, v.first);
  fs.renameSync(v.github + '.away', v.github);
  assert.equal(v.run().code, 0);
  assert.deepEqual(v.installs().map(i => i.commit), [next], 'once it can be reached again the update comes');
});

test('a credential in REMOTE does not reach the status the page gets', async () => {
  const w = server({ settings: { REMOTE: 'https://someone:secret-token@127.0.0.1:9/sleutel.git' } });
  w.run();
  const s = w.status();
  assert.equal(s.result, 'error');
  assert.doesNotMatch(JSON.stringify(s), /secret-token/);
  assert.equal(s.remote, 'https://127.0.0.1:9/sleutel.git');
});

/* ---------------- runs that do nothing ---------------- */

test('while install.sh or another update holds the lock, a run says so and touches nothing', async () => {
  const w = server({ installed: false });
  w.push({ 'api/server.js': '// api 2\n' });
  fs.mkdirSync(path.join(w.root, 'run'), { recursive: true });
  const holder = spawn('flock', [path.join(w.root, LOCK), 'sleep', '30'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 100 && spawnSync('flock', ['-n', path.join(w.root, LOCK), 'true']).status === 0; i++) await sleep(50);
    const r = w.run();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /An update or install\.sh runs now/);
    assert.deepEqual(w.installs(), []);
    assert.ok(!w.exists('var/lib/sleutel'), 'no clone, no status, no log');
    assert.ok(!fs.existsSync(path.join(w.html, 'sleutel', 'update.json')));
  } finally { holder.kill(); }
});

test('with WHEN=off a run writes the status and does nothing else', async () => {
  const w = server({ settings: { WHEN: 'off' } });
  w.push({ 'api/server.js': '// api 2\n' });
  for (const args of [[], ['--check']]) {
    const r = w.run(args);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /off/);
    const s = w.status();
    assert.equal(s.result, 'off'); assert.equal(s.auto, false); assert.equal(s.when, 'off');
    assert.equal(s.installed, w.first);
  }
  assert.deepEqual(w.installs(), []);
  assert.ok(!w.exists(`${UPD}/src`), 'GitHub was not asked');
  assert.deepEqual(w.logs(), []);
});

test('--check fetches and says what would happen, installs nothing, and writes the status', async () => {
  const w = server();
  let r = w.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.equal(w.status().result, 'up-to-date');
  const next = w.push({ 'web/app/main.js': 'export const v = 2;\n' });
  r = w.run(['--check']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs(), []);
  assert.equal(w.installed(), w.first);
  const s = w.status();
  assert.equal(s.result, 'skipped'); assert.equal(s.latest, next); assert.equal(s.installed, w.first);
  assert.match(s.message, new RegExp(`${next.slice(0, 7)} is newer than the version that runs \\(${w.first.slice(0, 7)}\\) and would be installed \\(the page only`));
  assert.match(r.out, /would be installed/);
  // The run without --check then installs it.
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[next, '--page']]);
});

test('settings that make no sense, or an update.env that others than root may change, stop the run before GitHub is asked', async () => {
  for (const lines of [{ WHEN: 'weekly' }, { VERIFY: 'yes' }, { BRANCH: 'no..branch' }]) {
    const w = server({ settings: lines });
    w.push({ 'api/server.js': '// api 2\n' });
    const r = w.run();
    assert.equal(r.code, 1, r.out);
    assert.equal(w.status().result, 'error');
    assert.match(w.status().message, new RegExp(Object.keys(lines)[0]));
    assert.deepEqual(w.installs(), []);
    assert.ok(!w.exists(`${UPD}/src`));
  }
  const w = server();
  fs.chmodSync(path.join(w.root, 'etc', 'sleutel', 'update.env'), 0o666);
  w.push({ 'api/server.js': '// api 2\n' });
  const r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.equal(w.status({ page: false }).result, 'error', 'where the page is comes from that file too');
  assert.match(w.status({ page: false }).message, /others than root/);
  assert.deepEqual(w.installs(), []);
});

/* ---------------- what it keeps and says ---------------- */

test('the status is valid JSON after every kind of run, and only the newest 10 run logs stay', async () => {
  const w = server();
  for (let i = 0; i < 12; i++) { assert.equal(w.run().code, 0); w.status(); }
  const logs = w.logs();
  assert.equal(logs.length, 10);
  assert.ok(logs.every(l => /^\d{8}-\d{6}-\d+\.log$/.test(l)), logs.join(' '));
  const newest = fs.readFileSync(path.join(w.upd, 'runs', logs[9]), 'utf8');
  assert.match(newest, /Up to date/);
  // A message with quotes, backslashes, tabs and control characters still gives valid JSON.
  const odd = w.push({ behaviour: 'fail-early\n', 'install.sh': STAND_IN.replace('exit 1\nfi', 'printf \'a "quoted" \\\\ back\\tslash \\033[1mbold\\033[0m\\n\'; exit 1\nfi') });
  assert.equal(w.run().code, 1);
  const s = w.status();
  assert.equal(s.failed, odd);
  assert.match(s.message, /a "quoted" \\ back slash \[1mbold\[0m/);
});

test('--status says in plain words what the last run found and did', async () => {
  const w = server();
  let r = w.run(['--status']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /has not run on this server yet/);
  const bad = w.push({ behaviour: 'fail-early\n' });
  w.run();
  r = w.run(['--status']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Automatic updates: +hourly, from .*github\.git, branch main/);
  assert.match(r.out, new RegExp(`Installed: +${w.first}`));
  assert.match(r.out, new RegExp(`Not tried again: +${bad}`));
  assert.match(r.out, /an update failed/);
  assert.match(r.out, /The image sleutel-api could not be built/, 'the message, with its lines');
  assert.doesNotMatch(r.out, /\\n|\{|"result"/, 'words, not JSON');
});

test('it is for root: someone else is told so, and nothing is done', async () => {
  const w = server();
  fs.writeFileSync(path.join(w.dir, 'bin', 'id'), '#!/bin/sh\necho 1000\n', { mode: 0o755 });
  const r = w.run();
  assert.equal(r.code, 1);
  assert.match(r.out, /Run this as root/);
  assert.ok(!w.exists(`${UPD}/status.json`));
});

test('an unknown option is refused, and --help shows what the updater does', async () => {
  const w = server();
  let r = w.run(['--now']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Unknown option --now/);
  r = w.run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.out, /sleutel-update --check/);
  assert.doesNotMatch(r.out, /^#|set -euo/m);
});

test('install.sh --page does not write down what runs (beside the page, what ran before runs): after a version that changes only the page, the updater does, and says why', async () => {
  const w = server();
  const page = w.push({ 'web/app/main.js': 'export const v = 2;\n', 'web/behaviour': 'quiet\n' });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[page, '--page']]);
  assert.equal(w.installed(), page);
  assert.match(r.out, new RegExp(`only the page changed, so all of ${page.slice(0, 7)} runs now; sleutel-update wrote that down`));
  assert.doesNotMatch(r.out, /did not write down/);
});

/* ---------------- what wrong settings, killed runs and a full disk leave behind ---------------- */

test('INSTALL_ARGS may hold --no-dev and nothing else: another word stops the run before GitHub is asked, and is never run as shell code', async () => {
  for (const args of ['--page', 'not-an-option', '--nginx', '--help', '--no-dev --page', '--no-dev; touch PWNED', '$(touch PWNED)', '`touch PWNED`']) {
    const w = server({ settings: { INSTALL_ARGS: args.replace('PWNED', path.join(os.tmpdir(), 'sleutel-update-pwned')) } });
    w.push({ 'api/server.js': '// api 2\n' });
    const r = w.run();
    assert.equal(r.code, 1, `${args}: ${r.out}`);
    const s = w.status();
    assert.equal(s.result, 'error', args);
    assert.match(s.message, /^INSTALL_ARGS=.* may hold --no-dev and nothing else\. Nothing was fetched or installed\./, args);
    assert.deepEqual(w.installs(), [], `${args}: install.sh was not run`);
    assert.ok(!w.exists(`${UPD}/src`), `${args}: GitHub was not asked`);
    assert.equal(w.installed(), w.first);
  }
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'sleutel-update-pwned')), 'nothing of it ran');
  // --no-dev, or none, is a full install as before.
  for (const args of ['--no-dev', '', '  --no-dev  ']) {
    const w = server({ settings: { INSTALL_ARGS: args } });
    const next = w.push({ 'api/server.js': '// api 2\n' });
    assert.equal(w.run().code, 0, args);
    assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[next, args.trim()]], args);
  }
});

test('the lock files of git that a killed run left in the clone do not stop the updates after it', async () => {
  for (const lock of ['refs/remotes/origin/main.lock', 'index.lock', 'HEAD.lock']) {
    const w = server();
    assert.equal(w.run().code, 0);
    // A run killed (SIGKILL, a power cut) while git fetched or checked out leaves the file git locks with.
    fs.mkdirSync(path.dirname(path.join(w.upd, 'src', '.git', lock)), { recursive: true });
    fs.writeFileSync(path.join(w.upd, 'src', '.git', lock), '');
    const next = w.push({ 'api/server.js': '// api 2\n' });
    const r = w.run();
    assert.equal(r.code, 0, `${lock}: ${r.out}`);
    assert.deepEqual(w.installs().map(i => i.commit), [next], lock);
    assert.equal(w.installed(), next, lock);
    assert.equal(w.status().result, 'updated', lock);
    assert.equal(w.failed(), null, lock);
  }
});

test('a version that cannot be checked out in the clone does not count as one that failed: the clone is made again, and the next run installs it', async () => {
  const w = server();
  assert.equal(w.run().code, 0);
  // Something in the clone that git cannot get past (here a folder where git puts a lock file while it checks out).
  fs.mkdirSync(path.join(w.upd, 'src', '.git', 'HEAD.lock'));
  const next = w.push({ 'api/server.js': '// api 2\n' });
  let r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs(), [], 'install.sh did not run: nothing changed on the server');
  const s = w.status();
  assert.equal(s.result, 'error');
  assert.match(s.message, new RegExp(`^${next.slice(0, 7)} could not be checked out in .*, so nothing was installed\\. The clone was removed; the next run makes it again and tries again\\.`));
  assert.equal(s.failed, null);
  assert.equal(w.failed(), null);
  assert.equal(w.installed(), w.first);
  assert.ok(!w.exists(`${UPD}/src`));
  r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [next]);
  assert.equal(w.installed(), next);
  assert.equal(w.status().result, 'updated');
});

test('a version whose install was stopped twice before install.sh ended (an install that hangs) is not started a third time', async () => {
  const w = server();
  const slow = w.push({ behaviour: 'slow\n', 'api/server.js': '// api 2\n' });
  for (let i = 1; i <= 2; i++) {
    const run = w.start();
    for (let j = 0; j < 200 && w.installs().length < i; j++) await sleep(50);
    assert.equal(w.installs().length, i, run.out());
    assert.equal(await run.stop('SIGTERM'), 143, run.out());      // the timer stops a run after an hour
    assert.equal(w.status().result, 'error');
    assert.equal(w.failed(), null, 'a stop is no failure');
  }
  let r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.equal(w.installs().length, 2, 'not started a third time');
  const s = w.status();
  assert.equal(s.result, 'failed');
  assert.equal(s.failed, slow);
  assert.match(s.message, new RegExp(`^Installing ${slow.slice(0, 7)} was stopped twice before install\\.sh ended .*, so it is not tried again; a newer version on main is\\.`));
  assert.equal(w.installed(), w.first);
  r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.equal(w.status().result, 'skipped');
  assert.equal(w.installs().length, 2);
  // A newer version is installed, and gets two tries of its own.
  const fixed = w.push({ behaviour: 'ok\n' }, 'the fix');
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().slice(2).map(i => i.commit), [fixed]);
  assert.ok(!fs.existsSync(path.join(w.upd, 'trying')), 'nothing is left of the count');
});

test('a run that is stopped or killed while it puts the version before back leaves that to the next run, which finishes it', async () => {
  for (const signal of ['SIGKILL', 'SIGTERM']) {
    const w = server();
    // The new version is installed and fails a check (install.sh writes it down: it runs now); putting the version
    // before back hangs, and the run is stopped there.
    const bad = w.push({ behaviour: 'fail-check\n', 'api/server.js': '// api 2\n' });
    w.hang(w.first);
    const run = w.start();
    for (let j = 0; j < 200 && w.installs().length < 2; j++) await sleep(50);
    assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first], `${signal}: ${run.out()}`);
    await run.stop(signal);
    assert.equal(w.installed(), bad, `${signal}: the version that failed runs`);
    w.hang(w.first, false);
    // --check says so, and leaves it to the next update.
    const c = w.run(['--check']);
    assert.equal(c.code, 0, `${signal}: ${c.out}`);
    assert.equal(w.status().result, 'skipped', signal);
    assert.match(w.status().message, new RegExp(`^Checked only: the update to ${bad.slice(0, 7)} failed, and the run that put the version before, ${w.first.slice(0, 7)}, back was stopped\\. The next update installs ${w.first.slice(0, 7)} again\\.`), signal);
    assert.equal(w.installs().length, 2, signal);
    const r = w.run();
    assert.equal(r.code, 1, `${signal}: ${r.out}`);
    assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[bad, '--no-dev'], [w.first, '--no-dev'], [w.first, '--no-dev']], signal);
    assert.equal(w.installed(), w.first, `${signal}: the version before runs again`);
    const s = w.status();
    assert.equal(s.result, 'failed', signal);
    assert.equal(s.failed, bad, signal);
    assert.match(s.message, new RegExp(`^The update to ${bad.slice(0, 7)} failed, and the run that put the version before back was stopped\\. ${w.first.slice(0, 7)} was installed again now and runs\\. ${bad.slice(0, 7)} is not tried again; a newer version on main is\\.`), signal);
    // And that is done: the next run does not try the version that failed again.
    assert.equal(w.run().code, 0, signal);
    assert.equal(w.status().result, 'skipped', signal);
    assert.equal(w.installs().length, 3, signal);
  }
});

test('when the way back that a stopped run left fails too, the next run says so', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-check\n', 'api/server.js': '// api 2\n' });
  w.hang(w.first);
  const run = w.start();
  for (let j = 0; j < 200 && w.installs().length < 2; j++) await sleep(50);
  await run.stop('SIGKILL');
  w.hang(w.first, false);
  // Meanwhile the install of the version before no longer works on this server.
  w.breaks(w.first);
  const r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first, w.first]);
  const s = w.status();
  assert.equal(s.result, 'failed');
  assert.equal(s.failed, bad);
  assert.match(s.message, new RegExp(`^The update to ${bad.slice(0, 7)} failed, and the run that put the version before back was stopped\\. Installing the version before, ${w.first.slice(0, 7)}, again failed too \\(install\\.sh stopped with exit status 1\\): run bash install\\.sh by hand\\.\nWhat install\\.sh said last:\n(.*\n){4}The image sleutel-api could not be built`));
  // It is not tried again and again, and the next run does not call the version that failed up to date.
  const again = w.run();
  assert.equal(again.code, 1, again.out);
  assert.equal(w.installs().length, 3);
  assert.equal(w.status().result, 'failed');
  assert.equal(w.status().failed, bad);
  assert.match(w.status().message, /again failed too/);
});

test('when the version before fails too on the way back, the runs after it keep saying so until install.sh is run by hand: never up to date', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-check\n', 'api/server.js': '// api 2\n' });
  // The new version fails a check after it was installed, so it runs; installing the version before fails quickly.
  w.breaks(w.first);
  let r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first]);
  assert.equal(w.installed(), bad, 'the version that failed its checks runs');
  assert.match(w.status().message, /again failed too/);
  const b = bad.slice(0, 7), f = w.first.slice(0, 7);
  for (const args of [[], [], ['--check']]) {
    r = w.run(args);
    assert.equal(r.code, 1, `${args}: ${r.out}`);
    assert.equal(w.installs().length, 2, `${args}: nothing is started`);
    const s = w.status();
    assert.equal(s.result, 'failed', `${args}: ${s.message}`);
    assert.equal(s.failed, bad, String(args));
    assert.match(s.message, new RegExp(`^The update to ${b} failed\\. Installing the version before, ${f}, again failed too: run bash install\\.sh by hand\\.$`), String(args));
    assert.doesNotMatch(s.message, /Up to date/);
  }
  // install.sh by hand chooses what runs and removes what the way back left (see installer.test.js); from then on
  // the updates come again.
  fs.rmSync(path.join(w.upd, 'back'));
  const fixed = w.push({ behaviour: 'ok\n', 'api/server.js': '// api 3\n' }, 'the fix');
  r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.equal(w.installed(), fixed);
  assert.equal(w.status().result, 'updated');
});

test('a way back that hangs is started twice at most, as a new version is: after that every run installs nothing, says to run install.sh by hand and frees the lock at once', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-check\n', 'api/server.js': '// api 2\n' });
  w.hang(w.first);      // every install of the version before hangs
  // The new version fails a check (it runs now); putting the version before back hangs, and the timer stops the run.
  let run = w.start();
  for (let j = 0; j < 200 && w.installs().length < 2; j++) await sleep(50);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first], run.out());
  assert.equal(await run.stop('SIGTERM'), 143, run.out());
  // Meanwhile a fix comes on GitHub. The next run starts the way back a second time, and it hangs again.
  const fixed = w.push({ behaviour: 'ok\n', 'api/server.js': '// api 3\n' }, 'the fix');
  run = w.start();
  for (let j = 0; j < 200 && w.installs().length < 3; j++) await sleep(50);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first, w.first], run.out());
  assert.equal(await run.stop('SIGTERM'), 143, run.out());
  // Not a third time. Every run after it, --check too, says so at once and installs nothing, and the lock is free
  // between runs (install.sh by hand is not told that an update runs).
  const b = bad.slice(0, 7), f = w.first.slice(0, 7);
  for (const args of [[], [], ['--check']]) {
    const t = Date.now(), r = w.run(args);
    assert.equal(r.code, 1, `${args}: ${r.out}`);
    assert.ok(Date.now() - t < 15000, `${args}: the run took ${Date.now() - t} ms`);
    assert.equal(w.installs().length, 3, `${args}: nothing is started`);
    const s = w.status();
    assert.equal(s.result, 'failed', String(args));
    assert.equal(s.failed, bad, String(args));
    assert.match(s.message, new RegExp(`^The update to ${b} failed, and the run that put the version before back was stopped\\. Installing the version before, ${f}, again failed too \\(it was stopped both times before install\\.sh ended\\): run bash install\\.sh by hand\\.$`), String(args));
    assert.doesNotMatch(s.message, /was stopped twice before install\.sh ended/, 'the page reads it as a way back that failed, not as a new version that hangs');
    assert.match(r.out, /again failed too/);
    assert.equal(spawnSync('flock', ['-n', path.join(w.root, LOCK), 'true']).status, 0, `${args}: the lock is free`);
  }
  assert.equal(w.installed(), bad, 'what runs is left as it is, for whoever runs install.sh by hand');
  // install.sh by hand chooses what runs (here in a checkout of the version before) and ends the way back that was
  // left (see installer.test.js); from then on the updates come again, the fix first.
  w.hang(w.first, false);
  fs.rmSync(path.join(w.upd, 'back'));
  fs.writeFileSync(path.join(w.upd, 'installed'), w.first + '\n');
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs().slice(3).map(i => i.commit), [fixed]);
  assert.equal(w.installed(), fixed);
  assert.equal(w.status().result, 'updated');
});

test('a way back that a stopped run left, whose version cannot be checked out in the clone, is not given up: the clone is made again and the next run puts the version before back', async () => {
  const w = server();
  const bad = w.push({ behaviour: 'fail-check\n', 'api/server.js': '// api 2\n' });
  w.hang(w.first);
  const run = w.start();
  for (let j = 0; j < 200 && w.installs().length < 2; j++) await sleep(50);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first], run.out());
  await run.stop('SIGKILL');
  w.hang(w.first, false);
  // Something in the clone that git cannot get past (as in the test of a version that cannot be checked out).
  fs.mkdirSync(path.join(w.upd, 'src', '.git', 'HEAD.lock'));
  let r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.equal(w.installs().length, 2, 'install.sh did not run: nothing changed on the server');
  let s = w.status();
  assert.equal(s.result, 'error');
  assert.match(s.message, new RegExp(`^${w.first.slice(0, 7)} could not be checked out in .*, so nothing was installed and the version before was not put back yet\\. The clone was removed; the next run makes it again and tries again\\.`));
  assert.ok(!w.exists(`${UPD}/src`));
  assert.ok(w.exists(`${UPD}/back`), 'the way back is still to be done');
  assert.equal(w.installed(), bad);
  // The next run makes the clone again and puts the version before back. A try that could not even check it out
  // does not count as one that was stopped.
  r = w.run();
  assert.equal(r.code, 1, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [bad, w.first, w.first]);
  assert.equal(w.installed(), w.first, 'the version before runs again');
  s = w.status();
  assert.equal(s.result, 'failed');
  assert.equal(s.failed, bad);
  assert.match(s.message, new RegExp(`^The update to ${bad.slice(0, 7)} failed, and the run that put the version before back was stopped\\. ${w.first.slice(0, 7)} was installed again now and runs\\.`));
  assert.ok(!w.exists(`${UPD}/back`));
  // And that is done: the version that failed is not tried again.
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'skipped');
  assert.equal(w.installs().length, 3);
});

test('on a disk that takes no more data the status of the run before stays whole, for --status and for the page', async () => {
  const w = server();
  assert.equal(w.run().code, 0);
  const own = fs.readFileSync(path.join(w.upd, 'status.json'), 'utf8'), copy = fs.readFileSync(path.join(w.html, 'sleutel', 'update.json'), 'utf8');
  JSON.parse(own);
  w.push({ 'api/server.js': '// api 2\n' });
  // No write to a file gets through (a limit on the size of files stands in for a full disk; its signal is left
  // aside, so a write fails as on a full disk).
  const r = spawnSync('bash', ['-c', 'trap "" XFSZ; ulimit -f 0; exec bash "$@"', '_', UPDATER], { env: w.env, encoding: 'utf8', timeout: 60000 });
  const out = r.stdout + r.stderr;
  assert.equal(r.status, 1, out);
  assert.equal(fs.readFileSync(path.join(w.upd, 'status.json'), 'utf8'), own, 'status.json is the one of the run before');
  assert.equal(fs.readFileSync(path.join(w.html, 'sleutel', 'update.json'), 'utf8'), copy, 'and so is the page\'s copy');
  assert.match(out, /status\.json could not be written \(is the disk full\?\)/);
  assert.deepEqual(fs.readdirSync(w.upd).filter(f => f.startsWith('.')), [], 'no half file is left behind');
  assert.deepEqual(fs.readdirSync(path.join(w.html, 'sleutel')).filter(f => f.startsWith('.')), []);
  assert.deepEqual(w.installs(), []);
  // With room again, the update comes.
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'updated');
});

test('a git that goes on after its 5 minutes, deaf to being stopped, is killed: the run gives up within seconds and frees the lock', async () => {
  const w = server();
  assert.equal(w.run().code, 0);      // the clone is there
  w.push({ 'api/server.js': '// api 2\n' });
  const which = c => spawnSync('bash', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim();
  // Here 5 minutes last 2 seconds, and 30 seconds 1; a fetch hangs and does not stop when it is asked to.
  fs.writeFileSync(path.join(w.dir, 'bin', 'timeout'), `#!/usr/bin/env bash
k=(); if [ "$1" = -k ]; then k=(-k "$(( $2 / 30 ))"); shift 2; fi
d=$1; shift
exec ${which('timeout')} "\${k[@]}" "$(( d == 300 ? 2 : d ))" "$@"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(w.dir, 'bin', 'git'), `#!/usr/bin/env bash
case " $* " in *" fetch "*) trap '' TERM; sleep 20; exit 0 ;; esac
exec ${which('git')} "$@"
`, { mode: 0o755 });
  const t = Date.now(), r = w.run();
  const took = Date.now() - t;
  assert.equal(r.code, 1, r.out);
  assert.ok(took < 12000, `the run took ${took} ms`);
  const s = w.status();
  assert.equal(s.result, 'error');
  assert.match(s.message, /could not be reached, or has no branch main \(git: it did not answer within 5 minutes\)/);
  assert.deepEqual(w.installs(), []);
  assert.equal(spawnSync('flock', ['-n', path.join(w.root, LOCK), 'true']).status, 0, 'the lock is free again');
});

test('the clone is root\'s alone: an address with a name and password in it (REMOTE) cannot be read from it by others', async () => {
  const w = server({ installed: false });
  assert.equal(w.run().code, 0);
  const mode = () => fs.statSync(path.join(w.upd, 'src')).mode & 0o777;
  assert.equal(mode(), 0o700);
  // A clone made by an earlier sleutel-update is made root's alone too.
  fs.chmodSync(path.join(w.upd, 'src'), 0o755);
  assert.equal(w.run().code, 0);
  assert.equal(mode(), 0o700);
});

/* ---------------- paired devices: only signed versions while one is paired (README: Paired devices, updates) ---------------- */

test('with a paired device, an unsigned newest version is refused with its text, also with VERIFY=0', async () => {
  for (const settings of [{}, { VERIFY: 0 }]) {
    const w = server({ settings });
    w.api({ paired: 1 });
    const next = w.push({ 'api/server.js': '// api 2\n' });
    const r = w.run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(w.installs(), [], 'nothing was installed');
    const s = w.status();
    assert.equal(s.result, 'refused'); assert.equal(s.latest, next); assert.equal(s.installed, w.first);
    assert.match(s.message, /Devices are paired with this server, so only signed versions are installed \(README: Paired devices, updates\)\. Nothing was installed\./);
    assert.match(s.message, /has no signature that git verify-commit accepts/, 'the words the page reads already (Settings › General › This app)');
    assert.match(s.message, /sign the commits of main/, 'and what lets it update by itself again');
    assert.match(r.out, /Devices are paired with this server/);
    assert.deepEqual(w.dockerCalls().map(c => c.split(' ').slice(0, 4).join(' ')), ['exec sleutel_api sh -c'], 'the running API was asked, once, by a script that only reads');
    assert.match(w.paired(), /^1 \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n$/, 'its answer is kept');
    const check = w.run(['--check']);
    assert.match(check.out, /Devices are paired with this server/, '--check says the same');
    assert.deepEqual(w.installs(), []);
  }
});

test('a version whose signature git verify-commit accepts is installed while a device is paired', async () => {
  const w = server();
  w.api({ paired: 1 });
  const signer = w.signingKey();
  const unsigned = w.push({ 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'refused');
  const signed = w.push({ 'api/server.js': '// api 3\n' }, 'a signed version', { signer });
  const r = w.run();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(w.installs().map(i => i.commit), [signed]);
  assert.equal(w.status().result, 'updated');
  assert.notEqual(unsigned, signed);
});

test('when the API cannot be asked, the last answer counts', async () => {
  const w = server();
  w.api({ paired: 2 });
  const next = w.push({ 'api/server.js': '// api 2\n' });
  assert.equal(w.run().code, 0);
  assert.equal(w.status().result, 'refused');
  for (const state of ['down', 'unreadable']) {
    w.api(state);
    const r = w.run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(w.installs(), [], state + ': the API said last that devices are paired');
    assert.equal(w.status().result, 'refused');
    assert.match(w.status().message, /The API could not be asked now: what it said last \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\) counts\./);
    assert.match(w.paired(), /^2 /, 'and that answer stays as it was');
  }
  w.api({ paired: 0 });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => i.commit), [next], 'the API says none is paired any more');
  assert.match(w.paired(), /^0 /);
  w.api('down');
  const later = w.push({ 'api/server.js': '// api 3\n' });
  assert.equal(w.run().code, 0);
  assert.deepEqual(w.installs().map(i => i.commit), [next, later], 'that answer counts in turn while the API is away');
  assert.doesNotMatch(w.status().message, /Devices are paired/);
});

test('with no paired device, VERIFY=0 installs as before', async () => {
  // none paired; an API from before paired devices (no paired folder); an API that cannot be asked and never could be
  for (const state of [{ paired: 0 }, 'old', 'down']) {
    const w = server();
    w.api(state);
    const next = w.push({ 'api/server.js': '// api 2\n', 'web/app/main.js': 'export const v = 2;\n' });
    const r = w.run();
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(w.installs().map(i => [i.commit, i.args]), [[next, '--no-dev']], JSON.stringify(state));
    assert.equal(w.status().result, 'updated');
    assert.doesNotMatch(r.out, /Devices are paired/);
    assert.equal(w.paired() === null, state === 'down', 'an answer is kept only when there was one');
  }
  // VERIFY=1 without a paired device refuses as it did, in its own words.
  const v = server({ settings: { VERIFY: 1 } });
  v.api({ paired: 0 });
  v.push({ 'api/server.js': '// api 2\n' });
  v.run();
  assert.equal(v.status().result, 'refused');
  assert.match(v.status().message, /\(VERIFY=1 in /);
  assert.doesNotMatch(v.status().message, /Devices are paired/);
});
