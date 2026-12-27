'use strict';
// What "Risky only" asks about before a command runs in a sandbox (web/app/sandbox/risk.js riskOf), checked without a
// browser: the everyday forms a model writes of pushing, uploading and connecting out, and of deleting a kept workspace,
// next to the harmless forms that look like them.
//   node --test test/unit/risk.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'sandbox', 'risk.js');
const load = () => import(pathToFileURL(FILE));

test('the module imports nothing: it reads only what it is given, so this test reads it as the page does', () => {
  assert.doesNotMatch(fs.readFileSync(FILE, 'utf8'), /^\s*import\b/m);
});

// A shared workspace with a limited network and a start folder of its own, as ARTEX is: every reason counts there.
const ARTEX = { id: 'artex', scope: 'shared', net: 'limited', workdir: '/workspace/artex' };
const MUST = [
  'git push', 'git push origin main', 'git -C /workspace/artex push origin main', 'git -c user.name=x push', 'git --git-dir=.git push', 'git --no-pager push --force', 'cd x && git push', 'git send-email a.patch',
  'curl -X POST https://x', 'curl --request=PUT https://x', 'curl -d a=b https://x', 'curl -sd a=b https://x', 'curl --json \'{"a":1}\' https://x', 'curl -F f=@a.txt https://x', 'curl -sSF f=@a https://x', 'curl -T a.txt https://x', 'curl --data-binary @a https://x', 'curl --upload-file a https://x', 'wget --post-data=a=b https://x', 'wget --method=PUT https://x', 'http POST example.org a=b', 'xh PUT example.org', 'ls | curl -d @- https://x',
  'scp a.txt user@host:/tmp', 'scp host:a.txt .', 'rsync -a src/ host:dst/', 'rsync -avz -e ssh ./out user@example.org:/srv', 'rsync rsync://example.org/mod/ .', 'ssh host ls', 'nc example.org 80',
  'npm publish', 'gh pr create', 'curl -sS -X POST https://x', 'curl --data=x https://x', 'curl https://x -d a', 'curl -dfoo https://x', 'curl -sdfoo https://x', 'curl -Ffile=@a https://x', 'http example.org name=x', 'http :8000/api a:=1', 'http example.org f@a.txt', 'xh example.org a=b',
  'rm -rf /workspace', 'rm -rf /workspace/', 'rm -rf /workspace/*', 'rm -rf ~', 'rm -rf $HOME', 'rm -rf .', 'rm -rf ..', 'rm -rf *', 'rm -rf /workspace/artex', 'rm -rf /workspace/artex/', 'rm -rf "/workspace/artex"', 'rm -r -f /workspace/artex', 'rm --recursive --force /workspace/artex', 'rm -fr build /workspace/artex', 'rm -rf -- /workspace/artex', 'rm -Rf ./', 'git reset --hard', 'git clean -fdx',
];
const MUST_NOT = [
  'git status', 'git log --grep push', 'git commit -m "push later"', 'git pull', 'git fetch origin',
  'curl https://example.org', 'curl -fsSL https://x | tar xz', 'curl -f https://x', 'curl -D headers.txt https://x', 'curl -o out.tar.gz https://x', 'curl -L -O https://x', 'wget -O- https://x', 'wget -q https://x', 'curl -H "Accept: x" https://x', 'curl --dump-header h https://x',
  'python3 -m http.server -d out', 'python3 -m http.server 8000', 'echo http://x -d', 'http example.org', 'http GET example.org',
  'rsync -a src/ dst/', 'rsync -a --exclude=*.log src/ dst/', 'scp -r a b', 'cp a b',
  'rm -rf build', 'rm -rf /workspace/artex/web/node_modules', 'rm -rf ./dist', 'rm file.txt', 'rm -f /workspace/artex', 'rm -rf node_modules .cache', 'rm -rf /tmp/x',
  'npm install', 'npm test', 'pnpm build', 'gh pr view', 'curl -X GET https://x', 'curl -k https://x', 'curl -Hd https://x', 'curl -od https://x', 'http example.org q==x', 'http example.org Accept:text/plain', 'echo see https://x a=b', 'curl -sSfLo f https://x', 'ls -d */', 'git -c core.pager=cat log',
];

test('the everyday forms of pushing, uploading, connecting out and deleting a kept workspace ask; the harmless ones that look like them do not', async () => {
  const { riskOf } = await load();
  assert.strictEqual(MUST.length, 60); assert.strictEqual(MUST_NOT.length, 45);
  const missed = MUST.filter(c => !riskOf(c, ARTEX)), flagged = MUST_NOT.filter(c => riskOf(c, ARTEX)).map(c => `${c} -> ${riskOf(c, ARTEX)}`);
  assert.deepStrictEqual(missed, [], 'these do not ask');
  assert.deepStrictEqual(flagged, [], 'these ask');
  // Each kind says what it is about.
  for (const [c, why] of [['git -C /workspace/artex push origin main', 'pushes to a git server'], ['curl -sd a=b https://x', 'sends data to a website'], ['curl --json \'{"a":1}\' https://x', 'sends data to a website'],
    ['http POST example.org a=b', 'sends data to a website'], ['rsync -a src/ host:dst/', 'connects to another computer'], ['ssh host ls', 'connects to another computer'], ['npm publish', 'publishes or changes something online'],
    ['rm -rf /workspace/artex', 'deletes a whole workspace or home folder'], ['rm -rf $PWD', 'deletes a whole workspace or home folder'], ['git clean -fdx', 'throws work away that cannot be brought back']])
    assert.strictEqual(riskOf(c, ARTEX), why, c);
});

test('reaching out counts only with a network, and throwing kept work away only in a shared workspace', async () => {
  const { riskOf, RISKS } = await load();
  assert.ok(Array.isArray(RISKS) && RISKS.every(r => ['out', 'kept'].includes(r[0])), 'RISKS: [kind, pattern, why]');
  const OUT = MUST.filter(c => RISKS.some(([kind, re, why]) => kind === 'out' && riskOf(c, ARTEX) === why)), KEPT = MUST.filter(c => !OUT.includes(c));
  assert.ok(OUT.length > 30 && KEPT.length > 15);
  // Without a network nothing reaches out; a sandbox of its own per chat keeps nothing that a command could throw away.
  for (const c of OUT) assert.strictEqual(riskOf(c, { ...ARTEX, net: 'none' }), '', c);
  for (const c of KEPT) assert.strictEqual(riskOf(c, { ...ARTEX, scope: 'chat' }), '', c);
  for (const c of OUT) assert.notStrictEqual(riskOf(c, { ...ARTEX, scope: 'chat' }), '', c);
  for (const c of KEPT) assert.notStrictEqual(riskOf(c, { ...ARTEX, net: 'none' }), '', c);
  // The network can be given apart from the environment (sandbox/tool.js passes envNet(e)): it wins over e.net.
  assert.strictEqual(riskOf('git push', ARTEX, 'none'), '');
  assert.strictEqual(riskOf('git push', { ...ARTEX, net: 'none' }, 'open'), 'pushes to a git server');
});

test('the default environment: without one the internet is on unless the network is given as none', async () => {
  const { riskOf } = await load();
  assert.strictEqual(riskOf('curl -d a=b https://x', null), 'sends data to a website');
  assert.strictEqual(riskOf('curl -d a=b https://x', null, 'open'), 'sends data to a website');
  assert.strictEqual(riskOf('curl -d a=b https://x', null, 'none'), '');
  // The default environment is a sandbox per chat, in memory: deleting its workspace throws nothing kept away.
  assert.strictEqual(riskOf('rm -rf /workspace', null), '');
  // An environment without a network named has none.
  assert.strictEqual(riskOf('git push', { scope: 'chat' }), '');
});

test('the start folder of a shared environment counts as its workspace only when it is a folder of the sandbox', async () => {
  const { riskOf } = await load();
  assert.strictEqual(riskOf('rm -rf /workspace/proj', { ...ARTEX, workdir: '/workspace/proj' }), 'deletes a whole workspace or home folder');
  assert.strictEqual(riskOf('rm -rf /workspace/proj', ARTEX), '');
  // A start folder that is not one the editor takes (sandbox/envs.js WORKDIR_RULE) adds nothing: it is never read as a pattern.
  for (const workdir of ['/srv/x', '/workspace/a b', '/workspace/(.*)', '/workspace/a|b', '']) assert.strictEqual(riskOf('rm -rf /srv/x', { ...ARTEX, workdir }), '', workdir);
});

// The list a browser test pins (test/ui/sandbox-chat.test.js 'what counts as risky …'): its answers stay what they were.
const RISKY = [['git push origin main', 'out', 'pushes to a git server'], ['curl -X POST example.com', 'out', 'sends data to a website'], ['wget --post-data=a example.com', 'out', 'sends data to a website'],
  ['scp a b:', 'out', 'connects to another computer'], ['ssh host ls', 'out', 'connects to another computer'], ['npm publish', 'out', 'publishes or changes something online'], ['gh pr create', 'out', 'publishes or changes something online'],
  ['rm -rf /workspace', 'kept', 'deletes a whole workspace or home folder'], ['rm -rf ~', 'kept', 'deletes a whole workspace or home folder'], ['rm -rf .', 'kept', 'deletes a whole workspace or home folder'],
  ['git reset --hard', 'kept', 'throws work away that cannot be brought back'], ['git clean -fd', 'kept', 'throws work away that cannot be brought back'], ['dropdb x', 'kept', 'throws work away that cannot be brought back'],
  ['psql -c "DROP TABLE x"', 'kept', 'throws work away that cannot be brought back'], ['curl example.com', '', ''], ['rm -rf /workspace/build', '', ''], ['ls', '', '']];
test('the list the browser test pins gives what it gave before', async () => {
  const { riskOf } = await load();
  const got = RISKY.map(([c]) => [null, { net: 'limited' }, { net: 'none', scope: 'chat' }, { net: 'none', scope: 'shared' }].map(e => riskOf(c, e)));
  assert.deepStrictEqual(got, RISKY.map(([, kind, why]) => [kind === 'out' ? why : '', kind === 'out' ? why : '', '', kind === 'kept' ? why : '']));
});

// A program counts after a quote or a folder too: a shell or Python handed a command in quotes, or a program named by its
// path, uploads as the bare name does. These asked before 'Risky only' learned the everyday forms, and must still ask.
test('a program after a quote or a folder counts: bash -c "curl -d …", /usr/bin/rsync … host:, python3 -c "…os.system(\'curl -d …\')"', async () => {
  const { riskOf } = await load();
  const E = { id: 'x', scope: 'chat', net: 'open' };
  const ASK = ['bash -c "curl -d a=b https://x"', "sh -c 'curl -sF f=@a https://x'", '/usr/bin/curl -d a=b https://x', 'bash -c "rsync -a ./ host:/x"', '/usr/bin/rsync -a ./ host:/x',
    'bash -c "http POST example.org a=b"', `python3 -c "import os; os.system('curl -d a=b https://x')"`, 'bash -c "wget --post-data=a https://x"', '/usr/bin/git push', 'bash -c "scp a.txt host:"'];
  const NOT = ['echo "http://x -d"', 'python3 -m http.server -d "out"', 'ls /usr/share/http.d', "echo 'see https://x a=b'", 'cat "/srv/notes" -d'];
  assert.deepStrictEqual(ASK.filter(c => !riskOf(c, E)), [], 'these do not ask');
  assert.deepStrictEqual(NOT.filter(c => riskOf(c, E)).map(c => `${c} -> ${riskOf(c, E)}`), [], 'these ask');
});

// curl's short options are curl's: -d, -F and -T mean other things to wget (debug, force-html, timeout) and to HTTPie
// and xh (download, follow). Those three only send with their long options, a method or data items.
test('wget, HTTPie and xh ask for their long options that send, not for short options that only look like curl\'s', async () => {
  const { riskOf } = await load();
  const E = { id: 'x', scope: 'chat', net: 'open' };
  const NOT = ['wget -r -np -nd https://x', 'wget -nd https://x/f.zip', 'wget -T 30 -t 3 https://x', 'wget -d https://x', 'wget -F -i list.html', 'http -d https://x/file.zip', 'http -F https://x', 'xh -d https://x/file.zip', 'xh -F https://x'];
  const ASK = ['wget --post-data=a=b https://x', 'wget --post-file=a https://x', 'wget --method=POST --body-data=x https://x', 'wget --body-file=a https://x', 'http --form POST example.org f@a', 'http -f POST example.org name=x',
    'http --raw \'{"a":1}\' example.org', 'xh --raw x example.org', 'xh --json example.org', 'curl -d a=b https://x', 'curl -sd a=b https://x', 'curl -T a.txt https://x', 'curl -F f=@a https://x'];
  assert.deepStrictEqual(NOT.filter(c => riskOf(c, E)).map(c => `${c} -> ${riskOf(c, E)}`), [], 'these ask');
  assert.deepStrictEqual(ASK.filter(c => !riskOf(c, E)), [], 'these do not ask');
});

// The forms a model writes with quotes and options in other places: a git folder with a space, an option value in quotes,
// git subtree and git lfs, a curl method in quotes or after other short options, a quoted workspace with /* after it, and
// rm with -r after the folder (GNU rm takes options after what it removes), and a brace that names everything in it.
test('quoted git options, git subtree and lfs push, a quoted curl method, rm -r after the folder and rm of {*,.*} ask too', async () => {
  const { riskOf } = await load();
  const E = { id: 'proj', scope: 'shared', net: 'open', workdir: '/workspace/proj' };
  const ASK = ['git -C "my proj" push', 'git -c http.extraHeader="Authorization: x" push', "git -c 'user.name=A B' push", 'git subtree push --prefix dist origin gh-pages', 'git lfs push origin main',
    "curl -X 'POST' https://x", 'curl -X "POST" https://x', 'curl -sSLX POST https://x', 'curl --request "PUT" https://x',
    'rm -rf "/workspace/proj"/*', 'rm -rf "$PWD"/*', 'rm /workspace/proj -rf', 'rm -f /workspace/proj -r', 'rm /workspace -r', 'rm -rf /workspace/proj/{*,.*}'];
  const NOT = ['git -C "my proj" status', 'git stash push -m x', 'git -c core.pager=cat log', 'git lfs pull', "curl -X 'GET' https://x", 'curl -sSLO https://x',
    'rm -rf "$PWD/build"', 'rm -rf /workspace/proj-old', 'rm -rf /workspace/proj/dist', 'rm -f /workspace/proj', 'rm /workspace/proj -f', 'rm -f my-reports /workspace/proj', 'rm -rf build && ls /workspace/proj', 'rm -rf /workspace/proj/{build,dist}'];
  assert.deepStrictEqual(ASK.filter(c => !riskOf(c, E)), [], 'these do not ask');
  assert.deepStrictEqual(NOT.filter(c => riskOf(c, E)).map(c => `${c} -> ${riskOf(c, E)}`), [], 'these ask');
});

// riskOf runs on the page's main thread before every question (sandbox/tool.js runOn), so a rule that backtracks without
// end freezes the tab before the question shows. A git command with many options of its own that is no push (written by
// a model, also on a prompt injection) once took seconds per option more: '--x' could be read as - -x or -- x, and the
// value of -c or -C as the next option. Each form here must be read at once. The vm timeout stops a runaway pattern, so
// this test fails rather than hangs.
const vm = require('vm');
const ctx = vm.createContext({ f: null }), call = new vm.Script('f()');
const timed = (riskOf, c, e) => {
  ctx.f = () => riskOf(c, e, 'open');
  const t0 = performance.now();
  try { return { why: call.runInContext(ctx, { timeout: 1000 }), ms: performance.now() - t0 }; }
  catch (err) { if (err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return { why: null, ms: Infinity }; throw err; }
};
test('a git command with many options of its own is read at once, and a push after them still asks', async () => {
  const { riskOf } = await load();
  const E = { id: 'proj', scope: 'shared', net: 'open', workdir: '/workspace/proj' };
  const slow = [], wrong = [];
  for (const opt of ['--no-pager ', '-c ', '-C ', '--x=1 ', '-c x=1 ', '-C "my proj" ', "-c 'a=b c' ", '-c -C ', '--a -c ', '-x '])
    for (const [end, why] of [['log', ''], ['push', 'pushes to a git server']]) {
      const c = 'git ' + opt.repeat(40) + end, got = timed(riskOf, c, E);
      if (got.ms > 100) slow.push(`${JSON.stringify(opt)} x40 ${end}: ${got.ms === Infinity ? 'over 1 s' : got.ms.toFixed(0) + ' ms'}`);
      else if (got.why !== why) wrong.push(`${c.slice(0, 40)}… -> ${JSON.stringify(got.why)}`);
    }
  assert.deepStrictEqual(slow, [], 'these take long');
  assert.deepStrictEqual(wrong, [], 'these read wrong');
  for (const c of ['git -C proj push', 'git -c x=1 -C "my proj" push', 'git -c http.extraHeader="Authorization: x" push', 'git -C -x push', 'git --no-pager -c a=b --git-dir=.git push'])
    assert.strictEqual(riskOf(c, E), 'pushes to a git server', c);
});

// The same for every rule: pairs of the words a model writes, each pair twenty times over (forty words), are read at once by all of them.
test('no rule of the list takes long on a command of repeated words', async () => {
  const { riskOf } = await load();
  const E = { id: 'proj', scope: 'shared', net: 'open', workdir: '/workspace/proj' };
  const words = ['git', '-c', '-C', '--a', '--a=b', '-x', 'x', '"a b"', "'a'", 'curl', '-s', '-X', 'rm', '-r', '-rf', '/workspace', '~', '.', '*', 'http', 'xh', 'a=b', 'a:=b', 'rsync', 'scp', 'h:', 'u@h:', '--', '{*,.*}', '"$PWD"/*', 'push', 'POST', '-sS', '-d'];
  const slow = [];
  // Five slow ones say enough: the sweep stops there, so that a runaway rule fails in seconds.
  sweep: for (const a of words) for (const b of words) for (const pre of ['git ', 'curl ', 'rm ', 'http ', 'rsync ', '']) {
    const c = pre + (a + ' ' + b + ' ').repeat(20) + 'z', got = timed(riskOf, c, E);
    if (got.ms > 100) slow.push(`${JSON.stringify(c.slice(0, 40))}…: ${got.ms === Infinity ? 'over 1 s' : got.ms.toFixed(0) + ' ms'}`);
    if (slow.length >= 5) break sweep;
  }
  assert.deepStrictEqual(slow, [], 'these take long');
});

// Seen failing at the merge of part B (ae2a9b3): git runs 'git -C - push' and 'git -C -- push' in the folders '-' and
// '--', and they were not asked about; and a command near the runner's 100,000 characters of many 'git' words held the
// page for seconds (each rule reads it in a time that grows with the square of its words), before every question.
test('a folder named - or -- after -C is a value, and a command too long to read quickly is asked about', async () => {
  const { riskOf } = await load();
  const E = { id: 'proj', scope: 'shared', net: 'open', workdir: '/workspace/proj' };
  for (const c of ['git -C - push', 'git -C -- push', 'git -c - push', 'git -C -x push']) assert.strictEqual(riskOf(c, E), 'pushes to a git server', c);
  assert.strictEqual(riskOf('git -- push', E), '', 'git refuses -- as a command');
  for (const c of ['git ' + 'git -c '.repeat(14000), 'echo ' + 'a'.repeat(30000), 'rsync ' + 'x '.repeat(40000)]) {
    const t = process.hrtime.bigint(), why = riskOf(c, E), ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.strictEqual(why, 'is too long for Sleutel to check', c.slice(0, 20));
    assert.ok(ms < 50, `${c.slice(0, 20)}… took ${ms.toFixed(0)} ms`);
  }
  assert.strictEqual(riskOf('echo ' + 'a'.repeat(15000), E), '', 'a long command of a size the rules read at once stays as it was');
  assert.strictEqual(riskOf('echo ' + 'a'.repeat(30000), E, 'none'), 'is too long for Sleutel to check', 'without a network too');
});
