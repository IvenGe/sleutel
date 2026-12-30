'use strict';
// No file of the repository holds a literal shaped like a real secret.
//   node --test test/unit/secret-shapes.test.js
// Every tracked file (git ls-files, without node_modules) is read as text and searched, line by line, for the shapes of
// real keys and tokens. A binary is skipped the way git decides it: a NUL byte in its first 8000 bytes. A made-up value
// that a test needs is put together at run time (['sk', 'ant', 'own'].join('-')), so that neither this test nor the
// privacy scan of a diff finds it; in a JSON file one character of it is written as an escape ("\u002e").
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

// [what it is, its shape]. The look-behind keeps a prefix that is the end of a longer word from counting.
const SHAPES = [
  ['an Anthropic key', new RegExp(`(?<![A-Za-z0-9_-])${j('sk-', 'ant-')}[a-z]+[0-9]{2}-${KEY}{20,}`)],         // key kind (api03, admin01, oat01), then 20 or more
  ['a GitHub token', new RegExp(`(?<![A-Za-z0-9_])${j('g', 'h')}[pousr]_[A-Za-z0-9]{36,}`)],                    // p and o, and the other kinds clients/protocol/redact.json hides
  ['a fine-grained GitHub token', new RegExp(`(?<![A-Za-z0-9_])${j('github', '_pat_')}[A-Za-z0-9_]{22,}`)],
  ['a GitLab token', new RegExp(`(?<![A-Za-z0-9_-])${j('gl', 'pat-')}${KEY}{20,}`)],
  ['a Slack token', new RegExp(`(?<![A-Za-z0-9_-])${j('xo', 'x')}[bp]-[0-9]{6,}-[A-Za-z0-9-]{6,}`)],
  ['an AWS access key', new RegExp(`(?<![A-Z0-9])${j('AK', 'IA')}[0-9A-Z]{16}(?![0-9A-Z])`)],
  ['the PEM header of a secret key', new RegExp(`-----BEGIN (?:[A-Z0-9]+ )*${j('PRIVATE', ' KEY')}(?: BLOCK)?-----`)],
  ['a JWT', new RegExp(`(?<![A-Za-z0-9_-])eyJ${KEY}{7,}\\.${KEY}{10,}\\.${KEY}{10,}`)],                         // three parts of 10 or more
];

// What is found in the files, as 'file:line: what (the first 10 characters…)'; never the whole value, which may be real.
function scan(root, files) {
  const found = [];
  for (const f of files) {
    const p = path.join(root, f);
    let st; try { st = fs.lstatSync(p); } catch { continue; }                   // in the index, but deleted in the tree
    if (!st.isFile()) continue;                                                  // a link or a submodule
    const bytes = fs.readFileSync(p);
    if (bytes.subarray(0, 8000).includes(0)) continue;                           // a binary
    bytes.toString('utf8').split('\n').forEach((line, i) => {
      for (const [what, shape] of SHAPES) { const m = shape.exec(line); if (m) found.push(`${f}:${i + 1}: ${what} (${m[0].slice(0, 10)}…)`); }
    });
  }
  return found;
}

function tracked() {
  try { return execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean); }
  catch { return null; }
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
