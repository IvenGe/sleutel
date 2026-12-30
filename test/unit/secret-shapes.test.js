'use strict';
// No file of the repository holds a literal shaped like a real secret.
//   node --test test/unit/secret-shapes.test.js
// Every tracked file (git ls-files, without node_modules), and every new one that is not ignored yet, is read as text and
// searched, line by line, for the shapes of real keys and tokens. A binary is skipped the way git decides it: a NUL byte
// in its first 8000 bytes. A made-up value that a test needs is put together at run time (['sk', 'ant', 'own'].join('-')),
// so that neither this test nor the privacy scan of a diff finds it; in a JSON file one character of it is written as an
// escape ("\u002e").
// How a literal of a key is told apart from a pattern that recognizes keys, or from a placeholder: a shape matches only
// where the key characters themselves (letters, digits, _ and -) follow the prefix. A regular expression has a class or
// a group in that place ('-[A-Za-z0-9_-]{93}AA', '(admin01|api01|oat01)'), a placeholder has dots or an ellipsis
// (the README's SITE_ANTHROPIC_KEY line), a JSON escape has a backslash: none of them is a key, and the third test reads
// such files to show it.
// The prefixes below are put together from parts, so that this file holds none of the strings the privacy scan looks for.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const j = (...parts) => parts.join('');
const KEY = '[A-Za-z0-9_-]';

// [what it is, its shape]. START keeps a prefix that is the end of a longer word from counting, and still counts one right
// after an escape that ends in a letter or a digit: \n, \r or \t in a string, or a %-escape of an address (%3D for =). A
// dash before it counts as a start too (<!--, a key glued to the comment that holds it).
const START = '(?:(?<![A-Za-z0-9_])|(?<=\\\\[nrt])|(?<=%[0-9A-Fa-f]{2}))';
const SHAPES = [
  ['an Anthropic key', new RegExp(`${START}${j('sk-', 'ant-')}[a-z]+[0-9]{2}-${KEY}{20,}`)],         // key kind (api03, admin01, oat01), then 20 or more
  ['a GitHub token', new RegExp(`${START}${j('g', 'h')}[pousr]_[A-Za-z0-9]{36,}`)],                    // p and o, and the other kinds clients/protocol/redact.json hides
  ['a fine-grained GitHub token', new RegExp(`${START}${j('github', '_pat_')}[A-Za-z0-9_]{22,}`)],
  ['a GitLab token', new RegExp(`${START}${j('gl', 'pat-')}${KEY}{20,}`)],
  ['a Slack token', new RegExp(`${START}${j('xo', 'x')}[bp]-[0-9]{6,}-[A-Za-z0-9-]{6,}`)],
  ['an AWS access key', new RegExp(`(?:(?<![A-Z0-9])|(?<=%[0-9A-F]{2}))${j('AK', 'IA')}[0-9A-Z]{16}(?![0-9A-Z])`)],
  ['the PEM header of a secret key', new RegExp(`-----BEGIN (?:[A-Z0-9]+ )*${j('PRIVATE', ' KEY')}(?: BLOCK)?-----`)],
  ['a JWT', new RegExp(`${START}eyJ${KEY}{7,}\\.${KEY}{10,}\\.${KEY}{10,}`)],                         // three parts of 10 or more
];

// The lines of a file as [number, text], read a part (PART bytes) at a time, never the whole file at once. A line longer
// than LONG is given in pieces of the same number, each with the last TAIL bytes of the one before it, so that a key that
// crosses from one piece to the next is still read whole (a key is far shorter than TAIL). A key in that overlap is seen
// twice: scan() keeps one of the two.
const PART = 1 << 20, LONG = 4 << 20, TAIL = 1024;
function* linesOf(fd) {
  const buf = Buffer.alloc(PART);
  let rest = Buffer.alloc(0), n = 1;
  for (let got; (got = fs.readSync(fd, buf, 0, PART, null)) > 0;) {
    let chunk = rest.length ? Buffer.concat([rest, buf.subarray(0, got)]) : buf.subarray(0, got), at;
    while ((at = chunk.indexOf(10)) >= 0) { yield [n++, chunk.subarray(0, at).toString('utf8')]; chunk = chunk.subarray(at + 1); }
    if (chunk.length > LONG) { yield [n, chunk.toString('utf8')]; chunk = chunk.subarray(chunk.length - TAIL); }
    rest = Buffer.from(chunk);
  }
  if (rest.length) yield [n, rest.toString('utf8')];
}

// What is found in the files, as 'file:line: what (the first 10 characters…)'; never the whole value, which may be real.
// A binary is told by a NUL byte in its first 8000 bytes, read before anything else: a big one (a disk image that is not
// ignored) is left without reading the rest.
function scan(root, files) {
  const found = new Set();
  for (const f of files) {
    const p = path.join(root, f);
    let st; try { st = fs.lstatSync(p); } catch { continue; }                   // in the index, but deleted in the tree
    if (!st.isFile()) continue;                                                  // a link or a submodule
    const fd = fs.openSync(p, 'r');
    try {
      const head = Buffer.alloc(8000), got = fs.readSync(fd, head, 0, head.length, 0);
      if (head.subarray(0, got).includes(0)) continue;                           // a binary
      for (const [n, line] of linesOf(fd)) {
        for (const [what, shape] of SHAPES) { const m = shape.exec(line); if (m) found.add(`${f}:${n}: ${what} (${m[0].slice(0, 10)}…)`); }
      }
    } finally { fs.closeSync(fd); }
  }
  return [...found];
}

// The files git keeps, and the new ones not ignored (not added yet: a check before the commit finds them). null without a
// .git (a copy of the files); a .git that git cannot read throws git's own words.
function tracked(root = ROOT) {
  if (!fs.existsSync(path.join(root, '.git'))) return null;
  return execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] })
    .split('\0').filter(Boolean);
}

test('no tracked file holds a literal shaped like a real key or token', (t) => {
  const files = tracked();
  if (!files) return t.skip('not a git checkout: there is no list of tracked files to read');
  const read = files.filter((f) => !f.split('/').includes('node_modules'));
  assert.ok(read.length > 100, 'the list of tracked files: ' + read.length);
  assert.deepEqual(scan(ROOT, read), [], 'Put a made-up value together at run time instead (for example [\'sk\', \'ant\', \'api03\', \'\'].join(\'-\') + ...), or write one character of it as an escape in JSON.');
});

// The proof that the test above finds what it looks for: a made-up value of each shape, put together here, in a file.
test('a made-up value of each shape is found in a file, with its line, and a binary file is not read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-shapes-'));
  try {
    const x = (s, n) => s.repeat(n);
    const made = [
      'ANTHROPIC_API_KEY=' + ['sk', 'ant', 'api03', x('Ab1_', 23) + 'xAA'].join('-'),
      'const admin = "' + ['sk', 'ant', 'admin01', x('z', 20)].join('-') + '";',
      'token: ' + j('gh', 'p_') + x('a1B2', 9),
      'GH=' + j('gh', 'o_') + x('Z', 36),
      j('github', '_pat_') + '11ABCDEFG0' + x('x', 12),
      j('gl', 'pat-') + 'xY12zW34vU56tS78rQ90',
      'SLACK=' + j('xo', 'xb-') + '1234567890-abcdefghij',
      'OAUTH=' + j('xo', 'xp-') + '123456-789012-ab12cd',
      'aws ' + j('AK', 'IA') + 'IOSFODNN7MADEUP0' + ' rest',
      j('-----BEGIN ', 'OPENSSH ', 'PRIVATE', ' KEY-----'),
      j('-----BEGIN ', 'PRIVATE', ' KEY-----'),
      'Authorization: Bearer ' + ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJtYWRlLXVwIn0', 'made-up-signature_0123'].join('.'),
      // Right after an escape that ends in a letter or a digit (\n, \t in a string, %3D in an address), or glued to the
      // start of an HTML comment: the key is still a key.
      'const keys = "X=1\\n' + ['sk', 'ant', 'api03', x('Q', 24)].join('-') + '";',
      'key:\\t' + ['sk', 'ant', 'oat01', x('r', 24)].join('-'),
      '{"token\\n' + j('gh', 'p_') + x('a1B2', 9) + '"}',
      '{"auth\\n' + ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJtYWRlLXVwIn0', 'made-up-signature_0123'].join('.') + '"}',
      'GET /ask?k%3D' + ['sk', 'ant', 'api03', x('Q', 24)].join('-'),
      'GET /ask?id%3D' + j('AK', 'IA') + 'IOSFODNN7MADEUP0',
      '<!--' + ['sk', 'ant', 'api03', x('Q', 24)].join('-') + '-->',
      'nothing on this line',
    ];
    fs.writeFileSync(path.join(dir, 'made-up.txt'), made.join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'made-up.bin'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.from('\n' + made.join('\n'))]));
    assert.deepEqual(scan(dir, ['made-up.txt', 'made-up.bin', 'not-there.txt']), [
      `made-up.txt:1: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
      `made-up.txt:2: an Anthropic key (${j('sk-', 'ant-', 'adm')}…)`,
      `made-up.txt:3: a GitHub token (${j('gh', 'p_')}a1B2a1…)`,
      `made-up.txt:4: a GitHub token (${j('gh', 'o_')}ZZZZZZ…)`,
      `made-up.txt:5: a fine-grained GitHub token (${j('github', '_pat')}…)`,
      `made-up.txt:6: a GitLab token (${j('gl', 'pat-')}xY12…)`,
      `made-up.txt:7: a Slack token (${j('xo', 'xb-')}12345…)`,
      `made-up.txt:8: a Slack token (${j('xo', 'xp-')}12345…)`,
      `made-up.txt:9: an AWS access key (${j('AK', 'IA')}IOSFOD…)`,
      'made-up.txt:10: the PEM header of a secret key (-----BEGIN…)',
      'made-up.txt:11: the PEM header of a secret key (-----BEGIN…)',
      'made-up.txt:12: a JWT (eyJhbGciOi…)',
      `made-up.txt:13: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
      `made-up.txt:14: an Anthropic key (${j('sk-', 'ant-', 'oat')}…)`,
      `made-up.txt:15: a GitHub token (${j('gh', 'p_')}a1B2a1…)`,
      'made-up.txt:16: a JWT (eyJhbGciOi…)',
      `made-up.txt:17: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
      `made-up.txt:18: an AWS access key (${j('AK', 'IA')}IOSFOD…)`,
      `made-up.txt:19: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
    ]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// What looks like a key at first sight but is none: the patterns that recognize keys, placeholders, escapes in JSON,
// values too short to be a key and prefixes without a key kind. The files that hold the patterns are read as they are.
test('the patterns that recognize keys, placeholders and too short values are not keys', () => {
  const notKeys = [
    'SITE_ANTHROPIC_KEY=' + j('sk-', 'ant-') + '...',                           // README
    "hint: '" + j('sk-', 'ant-') + "…'",                                         // web/app/core/providers.js
    "['anthropic', /^" + j('sk-', 'ant-') + '(admin01|api01|oat01)-[A-Za-z0-9_-]{20,}$/, \'admin\'],',
    "['anthropic', /^" + j('sk-', 'ant-') + 'api03-[A-Za-z0-9_-]{93}AA$/],',
    "const anthropic = '" + j('sk-', 'ant-') + "api03-' + 'Ab1_'.repeat(23) + 'x' + 'AA'",
    '"re": "\\\\b(' + j('gh', '[pousr]_') + '[A-Za-z0-9]{36,255}|' + j('github', '_pat_') + '[A-Za-z0-9_]{22,255})\\\\b"',
    '"re": "\\\\b(' + j('AK', 'IA') + '|ASIA)[0-9A-Z]{16}\\\\b"',
    '"re": "-----BEGIN [A-Z0-9 ]*' + j('PRIVATE', ' KEY') + '( BLOCK)?-----"',
    '"text": "export KEY=sk\\u002dant-api03-abcdefghijklmnopqrstuvwx"',
    '"text": "Bearer eyJhbGciOiJIUzI1NiJ9\\u002eeyJzdWIiOiIxMjM0NTY3ODkwIn0\\u002edozjgNryP4J3jVmNHl0w5N"',
    j('gh', 'p_') + 'short and ' + j('AK', 'IA') + '123',
    "key: '" + j('sk-', 'ant-') + "own-key-for-tests-0123456789abcdef'",          // no key kind
    'a PEM file that is public: -----BEGIN PUBLIC KEY-----',
  ];
  for (const line of notKeys) for (const [what, shape] of SHAPES) assert.doesNotMatch(line, shape, what + ' in ' + line);
  const files = ['web/app/features/vault-formats.js', 'README.md', 'clients/protocol/redact.json', 'clients/protocol/vectors/redact.json'];
  for (const f of files) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /sk-|PRIVATE|eyJ/, f + ' holds something that looks like a key at first sight');
  assert.deepEqual(scan(ROOT, files), []);
});

// The list holds what git keeps and what is new and not ignored yet: a file that holds a key and has not been through git
// add is found before it is committed (a check run before the commit), and .env or node_modules/ stay out. Without a .git
// there is no list (a copy of the files: the test is skipped); a .git that git cannot read (another owner, a broken link)
// fails with git's own words, never a skip that a planted key would pass.
test('the list of files holds new files not added yet, never ignored ones, and a checkout git cannot read fails', (t) => {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch { return t.skip('git is not installed'); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-shapes-git-')), bare = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-shapes-none-'));
  try {
    const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' });
    git('init', '-q');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'own.env\nnode_modules/\n');
    fs.writeFileSync(path.join(dir, 'kept.txt'), 'kept\n');
    git('add', '.gitignore', 'kept.txt');
    fs.writeFileSync(path.join(dir, 'new.test.js'), 'const key = "' + ['sk', 'ant', 'api03', 'Q'.repeat(24)].join('-') + '";\n');
    fs.writeFileSync(path.join(dir, 'own.env'), 'ignored\n');
    fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'ignored\n');
    assert.deepEqual(tracked(dir).sort(), ['.gitignore', 'kept.txt', 'new.test.js']);
    assert.deepEqual(scan(dir, tracked(dir)), [`new.test.js:1: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`]);
    assert.equal(tracked(bare), null, 'no .git: no list');
    fs.writeFileSync(path.join(bare, '.git'), 'gitdir: ' + path.join(bare, 'nowhere') + '\n');
    assert.throws(() => tracked(bare), /not a git repository/);
  } finally { for (const d of [dir, bare]) fs.rmSync(d, { recursive: true, force: true }); }
});

// A file is read in parts, never whole: a big binary that is not ignored (a disk image) is told by its first 8000 bytes
// and left, and a big text file is read a part at a time, with the line of a key still right where it crosses from one
// part to the next or sits at the end of a very long line.
test('a big file is read in parts: a big binary is left after its head, and a key in a big text file keeps its line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-shapes-big-'));
  try {
    const key = ['sk', 'ant', 'api03', 'Q'.repeat(24)].join('-');
    fs.closeSync(fs.openSync(path.join(dir, 'disk.raw'), 'w'));
    fs.truncateSync(path.join(dir, 'disk.raw'), 2 ** 31 + 1);                   // zeros, sparse: past what one read can hold
    const filler = 'x'.repeat(99) + '\n';                                       // 100 bytes a line
    const before = Math.floor((1 << 20) / 100);                                 // the key crosses the end of the first MiB
    const text = filler.repeat(before) + ' '.repeat((1 << 20) - before * 100 - 10) + key + '\n' + filler.repeat(3);
    fs.writeFileSync(path.join(dir, 'big.txt'), text);
    fs.writeFileSync(path.join(dir, 'long.txt'), 'first\n' + 'z '.repeat(3 << 20) + key + '\n');
    assert.deepEqual(scan(dir, ['disk.raw', 'big.txt', 'long.txt']), [
      `big.txt:${before + 1}: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
      `long.txt:2: an Anthropic key (${j('sk-', 'ant-', 'api')}…)`,
    ]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Without git (a copy of the files on a machine that has none), the tests that need it are skipped, not failed.
test('without git the tests that need it are skipped, not failed', () => {
  const none = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-shapes-path-'));
  const { NODE_TEST_CONTEXT, ...env } = process.env;                             // the run of its own reports as one, in TAP
  try {
    const out = execFileSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=the list of files holds new files', __filename],
      { env: { ...env, PATH: none }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.match(out, /# SKIP git is not installed/);
    assert.match(out, /# fail 0/);
  } finally { fs.rmSync(none, { recursive: true, force: true }); }
});
