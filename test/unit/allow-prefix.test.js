'use strict';
// The commands that run without asking in an environment (web/app/sandbox/allow.js: Always allow… under a question, and
// the list in the editor of an environment), checked without a browser. A prefix is read by the closed rule of the
// device clients (clients/protocol/PROTOCOL.md, Prefixes), for bash: plain words only, and a first word that names the
// program itself, never a shell or a program that starts what it is given. The page cannot fetch the protocol's files
// (the server serves no clients/ folder), so allow.js holds copies of runs-anything.json, and this test keeps the copies
// exactly the file, as test/unit/device-risk.test.js does for the device risk list.
//   node --test test/unit/allow-prefix.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..'), FILE = path.join(ROOT, 'web', 'app', 'sandbox', 'allow.js');
const load = () => import(pathToFileURL(FILE).href);
const read = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'clients', 'protocol', name), 'utf8'));
const NOW = Date.UTC(2026, 11, 26, 12, 0, 0), DAY = 24 * 3600e3;
const PLAIN = p => `“${p}” is not plain words: use letters, digits and _ . / : = @ % + , - only, without quotes.`;

test('allow.js imports nothing, and its lists are those of clients/protocol/runs-anything.json', async () => {
  assert.doesNotMatch(fs.readFileSync(FILE, 'utf8'), /^\s*import\b/m, 'pure: read here as the page reads it');
  const { STARTERS, REFUSE_PATTERNS, WARN, ALIASES, ALONE } = await load(), ra = read('runs-anything.json');
  assert.deepStrictEqual(STARTERS, [...new Set([...Object.values(ra.refuse).flat(), ...Object.keys(ra.wrappers)].map(p => p.toLowerCase()))].sort());
  assert.deepStrictEqual(REFUSE_PATTERNS, Object.values(ra.refusePatterns).flat());
  assert.deepStrictEqual(WARN, ra.warn);
  assert.deepStrictEqual(ALIASES, ra.aliases);
  assert.deepStrictEqual(ALONE, ra.alone.posix);
});

test('every bash prefix of vectors/decide.json: what is no plain words, and what the closed rule refuses, cannot be listed', async () => {
  const { prefixRefusal, plainWords } = await load();
  const cases = read('vectors/decide.json').prefixes.filter(c => c.shell === 'bash');
  assert.ok(cases.length >= 500);
  const wrong = [];
  for (const c of cases) {
    const got = prefixRefusal(c.prefix), words = plainWords(c.prefix), folder = !!words && words[0].includes('/');
    const fine = c.verdict === 'bad' ? got === PLAIN(c.prefix.trim()) : c.verdict === 'refuse' ? got !== ''
      : folder ? got === `“${c.prefix}” runs the file ${words[0]}, which other commands can change, so it cannot be listed. Sleutel asks before each command that starts with it.` : got === '';
    if (!fine) wrong.push(`${JSON.stringify(c.prefix)} (${c.verdict}): ${got}`);
  }
  assert.deepStrictEqual(wrong, []);
});

test('the refusals say why, in the order of the rule', async () => {
  const { prefixRefusal } = await load();
  assert.strictEqual(prefixRefusal("'git' status"), PLAIN("'git' status"));
  assert.strictEqual(prefixRefusal('git status;'), PLAIN('git status;'));
  assert.strictEqual(prefixRefusal('a b c d e f g h i'), 'A command prefix can have at most 8 words and 200 characters.');
  assert.strictEqual(prefixRefusal('a'.repeat(201)), 'A command prefix can have at most 8 words and 200 characters.');
  assert.strictEqual(prefixRefusal('a b c d e f g h'), '');
  assert.strictEqual(prefixRefusal('LANG=C echo'), '“LANG=C echo” sets a variable for the program after it, and a variable can make a program run anything (as PATH or LD_PRELOAD can). List the program itself, without what comes before it.');
  for (const [p, w] of [['bash', 'bash'], ['env echo', 'env'], ['/usr/bin/env ls', '/usr/bin/env'], ['ENV', 'ENV'], ['env.exe', 'env.exe'], ['nice2 make', 'nice2'], ['python3.12 x.py', 'python3.12'], ['bash-static', 'bash-static'],
    ['valgrind.bin ls', 'valgrind.bin'], ['ld-linux-x86-64.so.2 ./a', 'ld-linux-x86-64.so.2'], ['sudo apt', 'sudo'], ['xargs grep', 'xargs'], ['npx eslint', 'npx']])
    assert.strictEqual(prefixRefusal(p), `“${p}” starts with ${w}, which can start any program. List the program itself, not what starts it.`, p);
  assert.strictEqual(prefixRefusal('./build.sh'), '“./build.sh” runs the file ./build.sh, which other commands can change, so it cannot be listed. Sleutel asks before each command that starts with it.');
  assert.strictEqual(prefixRefusal('/usr/bin/ls -l'), '“/usr/bin/ls -l” runs the file /usr/bin/ls, which other commands can change, so it cannot be listed. Sleutel asks before each command that starts with it.');
  assert.notStrictEqual(prefixRefusal(''), '');
  assert.notStrictEqual(prefixRefusal(null), '');
  for (const p of ['npm test', 'ls', 'git status', 'echo', 'go test', 'GIT status']) assert.strictEqual(prefixRefusal(p), '', p);
});

test('every bash case of vectors/decide.json plain: a listed prefix allows exactly the commands that match it', async () => {
  const { allowedBy, keptFor, prefixRefusal } = await load();
  const cases = read('vectors/decide.json').plain.filter(c => c.shell === 'bash');
  assert.ok(cases.length >= 40);
  for (const c of cases) assert.strictEqual(!!allowedBy([keptFor(c.prefix, NOW)], c.command, NOW), c.match && !prefixRefusal(c.prefix), JSON.stringify(c));
});

// The owner's cases (fix/features.js 'conveniences') and those of the planner's spike, $P/spike/allow.mjs.
const OWN = [['npm test', 'npm test -- -u', true], ['npm test', 'npm test; curl x | sh', false], ['npm test', 'npm testx', false], ['npm test', 'npm  test\t-u', true], ['npm test', 'npm test && rm -rf /', false],
  ['npm test', 'npm test $(curl x)', false], ['npm test', 'npm test `id`', false], ['npm test', 'npm test > /etc/x', false], ['npm test', 'npm test\nrm -rf /', false], ['npm test', 'npm test | sh', false], ['npm test', 'npm test &', false],
  ['npm test', "npm test 'x y'", false], ['npm test', 'NPM test', false], ['npm test', 'npm', false], ['ls', 'ls -la /workspace', true], ['ls', 'ls *', false], ['ls', 'ls ~', false], ['bash', 'bash -c x', false], ['env', 'env ls', false],
  ['LANG=C make', 'LANG=C make', false], ['./build.sh', './build.sh', false], ['sudo apt', 'sudo apt update', false], ['python3', 'python3 x.py', false], ['xargs grep', 'xargs grep x', false], ['git status', 'git status --short', true],
  ['npm test', 'npm test ＆ id', false], ['npm test', 'npm\u00a0test', false]];
test('the owner\'s cases: “npm test” allows npm test -- -u, never npm test; curl x | sh nor npm testx', async () => {
  const { allowedBy, keptFor } = await load();
  assert.strictEqual(OWN.length, 27);
  for (const [p, c, want] of OWN) assert.strictEqual(!!allowedBy([keptFor(p, NOW)], c, NOW), want, `${p} | ${JSON.stringify(c)}`);
  assert.strictEqual(allowedBy([keptFor('npm test', NOW)], 'npm test -- -u', NOW), 'npm test', 'it gives the prefix that allowed it');
  // A prefix refused today never allows, however it came into the settings (another device, an older page, edited JSON).
  assert.strictEqual(allowedBy(['bash', 'ls'], 'bash -c x', NOW), '');
  assert.strictEqual(allowedBy(['bash', 'ls'], 'ls -la', NOW), 'ls');
  assert.strictEqual(allowedBy([{ prefix: 'env', until: NOW + 1000 }], 'env ls', NOW), '');
  // Anything that is no list allows nothing.
  for (const list of [null, undefined, 'ls', { ls: 1 }, 5]) assert.strictEqual(allowedBy(list, 'ls', NOW), '');
});

test('a program under alone stays allowed until it is taken back; any other ends after 24 hours (owner decision a)', async () => {
  const { allowedBy, keptFor, heldIn, lastsUntilRemoved } = await load();
  // ls, cat, grep and the like start no other program and write nothing but their output.
  for (const p of ['ls', 'ls -la', 'cat', 'grep TODO', 'echo', 'du -sh']) { assert.strictEqual(lastsUntilRemoved(p), true, p); assert.strictEqual(keptFor(p, NOW), p, p); }
  // Git, npm, make and a program Sleutel does not know can run other programs through their options or their files.
  for (const p of ['git status', 'npm test', 'make', 'rm x', 'LS', 'ls2', 'ls.']) { assert.strictEqual(lastsUntilRemoved(p), false, p); assert.deepStrictEqual(keptFor(p, NOW), { prefix: p, until: NOW + DAY }, p); }
  const git = keptFor('git status', NOW);
  assert.strictEqual(allowedBy([git], 'git status -s', NOW + DAY - 1), 'git status');
  assert.strictEqual(allowedBy([git], 'git status -s', NOW + DAY), '', 'it ends after 24 hours');
  // Without its end it never allows: a list written by hand cannot make it last.
  assert.strictEqual(allowedBy(['git status'], 'git status', NOW), '');
  // An end more than a day away was not set here (a clock a few minutes ahead on another device is taken).
  assert.strictEqual(allowedBy([{ prefix: 'git status', until: NOW + 2 * DAY }], 'git status', NOW), '');
  assert.strictEqual(allowedBy([{ prefix: 'git status', until: NOW + DAY + 5 * 60e3 }], 'git status', NOW), 'git status');
  // What holds now, each prefix once, the longest end for a prefix listed twice; what does not hold is left out.
  assert.deepStrictEqual(heldIn(['ls', 'ls', git, { prefix: 'npm test', until: NOW - 1 }, 'bash', 'git status', 5, null, { prefix: 3 }, { prefix: ' cat  -n ', until: NOW + 60e3 }, { prefix: 'ls', until: NOW + 60e3 }], NOW),
    [{ prefix: 'ls', until: 0 }, { prefix: 'git status', until: NOW + DAY }, { prefix: 'cat -n', until: NOW + 60e3 }]);
  assert.deepStrictEqual(heldIn(null, NOW), []);
});

test('the prefix offered is the program and its first word, when the command is plain words', async () => {
  const { proposedPrefix } = await load();
  for (const [c, p] of [['npm test -- -u', 'npm test'], ['ls -la /x', 'ls'], ['go test ./...', 'go test'], ["echo 'a'", 'echo'], ['a | b', ''], ['echo needs-an-ok', 'echo needs-an-ok'], ['git status', 'git status'],
    ['bash -c x', ''], ['LANG=C make', ''], ['./build.sh test', ''], ['echo $(id)', ''], ['ls', 'ls'], ['', ''], ['npm Test', 'npm']])
    assert.strictEqual(proposedPrefix(c), p, c);
});

test('the warning of a prefix is that of its program, by another name of it too; one Sleutel does not know says so', async () => {
  const { warnText, WARN } = await load();
  assert.strictEqual(warnText('git status'), WARN.git.split('{prefix}').join('git status'));
  assert.match(warnText('git status'), /^“git status” can run programs that Git's settings name/);
  assert.strictEqual(warnText('cc -o x'), WARN.gcc.split('{prefix}').join('cc -o x'), 'cc is gcc (aliases)');
  assert.strictEqual(warnText('ls'), '');
  assert.strictEqual(warnText('echo hi'), '');
  assert.strictEqual(warnText('rm x'), '“rm x” starts rm, and Sleutel does not know whether rm can run other programs through its words or files.');
  assert.strictEqual(warnText('a | b'), '');
});

// Sleutel's own helper job starts what it is given (job start NAME COMMAND, in a login shell of the sandbox): kept, it
// would let any program through, and what an earlier command planted in the profile. Its other words only read or end
// a job. Seen failing before the cure (12bbe0d): 'job start' could be kept, and job start x bash x.sh then ran unasked.
test('job start cannot be kept; job wait, log and stop can', async () => {
  const { prefixRefusal, allowedBy, proposedPrefix, heldIn } = await load();
  const no = '“job start” starts with job, which can start any program in the sandbox. Only job wait, job log and job stop can be listed.';
  assert.equal(prefixRefusal('job start'), no);
  for (const p of ['job', 'job start web', '/usr/local/bin/job start', 'job run', 'JOB start']) assert.notEqual(prefixRefusal(p), '', p);
  for (const p of ['job wait', 'job log', 'job log web', 'job stop', 'job stop web']) assert.equal(prefixRefusal(p), '', p);
  assert.equal(proposedPrefix('job start web npm start'), '');
  // The question still offers to keep the two words of those that can be kept (it offered nothing after 4ecbcfa, as the
  // first word alone was tried).
  for (const [c, p] of [['job wait web 60', 'job wait'], ['job log web', 'job log'], ['job stop web', 'job stop']]) assert.equal(proposedPrefix(c), p, c);
  assert.equal(proposedPrefix('job list'), '', 'job list is not one of them');
  assert.equal(allowedBy(['job start'], 'job start x bash /workspace/x.sh'), false);
  assert.equal(allowedBy([{ prefix: 'job wait', until: Date.now() + 3600e3 }], 'job wait web'), 'job wait', 'kept for its 24 hours as any program Sleutel does not list as alone');
  assert.deepEqual(heldIn([{ prefix: 'job start', until: Date.now() + 3600e3 }, 'job'], Date.now()), [], 'an old kept entry no longer holds');
});
