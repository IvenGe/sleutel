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
