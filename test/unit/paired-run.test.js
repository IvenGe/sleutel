'use strict';
// What the privacy mask holds back of a paired device's output because it cannot read it (web/app/paired/run.js
// looksEncoded; design device-control §5.2): text that looks encoded waits for Send. The usual tools wrap what they
// encode (base64 at 76 or -w N, xxd -p at 60) or space it out (od, xxd, hexdump -C), and each of those is held; the
// output of everyday commands is not. Pure, so it is read here as the page reads it.
//   node --test test/unit/paired-run.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'run.js')).href);

// A private text as a file holds it, and the forms the tools give it.
const TEXT = Buffer.from('Write to anna@example.com about the flat on Keizersgracht 12, Amsterdam, before Friday. Her number is 0612345678.');
const hx = x => x.toString(16).padStart(2, '0'), off = (i, w, b = 16) => i.toString(b).padStart(w, '0');
const rows = (b, n) => Array.from({ length: Math.ceil(b.length / n) }, (_, i) => b.subarray(i * n, i * n + n));
const wrap = (s, w) => s.match(new RegExp(`.{1,${w}}`, 'g')).join('\n') + '\n';
const ascii = r => r.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
const FORMS = {
  'base64 (wrapped at 76)': wrap(TEXT.toString('base64'), 76),
  'base64 -w 60': wrap(TEXT.toString('base64'), 60),
  'base64 -w 40': wrap(TEXT.toString('base64'), 40),
  'base64 -w 20': wrap(TEXT.toString('base64'), 20),
  'xxd -p': wrap(TEXT.toString('hex'), 60),
  'xxd -p -c 16': wrap(TEXT.toString('hex'), 32),
  xxd: rows(TEXT, 16).map((r, i) => `${off(i * 16, 8)}: ${[...r].map(hx).join('').match(/.{1,4}/g).join(' ')}  ${ascii(r)}`).join('\n') + '\n',
  'hexdump -C': rows(TEXT, 16).map((r, i) => `${off(i * 16, 8)}  ${[...r].slice(0, 8).map(hx).join(' ')}  ${[...r].slice(8).map(hx).join(' ')}  |${ascii(r)}|`).join('\n') + '\n',
  hexdump: rows(TEXT, 16).map((r, i) => `${off(i * 16, 7)} ${[...r].map(hx).join('').match(/.{1,4}/g).map(g => g.slice(2) + g.slice(0, 2)).join(' ')}`).join('\n') + '\n',
  'od -tx1': rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${[...r].map(hx).join(' ')}`).join('\n') + '\n',
  'od -An -tx1': rows(TEXT, 16).map(r => ' ' + [...r].map(hx).join(' ')).join('\n') + '\n',
  // od itself: octal words (its default), octal bytes (-b) and characters (-c), each after an offset of 7 octal digits.
  od: rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${Array.from({ length: Math.ceil(r.length / 2) }, (_, k) => off(r[2 * k] | (r[2 * k + 1] || 0) << 8, 6, 8)).join(' ')}`).join('\n') + '\n',
  'od -b': rows(TEXT, 16).map((r, i) => `${off(i * 16, 7, 8)} ${[...r].map(x => off(x, 3, 8)).join(' ')}`).join('\n') + '\n',
  'od -c': rows(Buffer.concat([TEXT, Buffer.from('\n\u00e9')]), 16).map((r, i) => off(i * 16, 7, 8) + [...r].map(x => (x === 10 ? '\\n' : x >= 32 && x < 127 ? String.fromCharCode(x) : off(x, 3, 8)).padStart(4)).join('')).join('\n') + '\n',
  'one hex line': TEXT.toString('hex') + '\n',
  'one base64 line': TEXT.toString('base64') + '\n',
};

test('what the tools make of a private text is held: wrapped base64 and hex, and spaced hex dumps', async () => {
  const { looksEncoded } = await load();
  for (const [form, text] of Object.entries(FORMS)) assert.strictEqual(looksEncoded(text), true, `${form}:\n${text.split('\n').slice(0, 2).join('\n')}`);
  // Among other lines, as a command prints them.
  assert.strictEqual(looksEncoded(`notes.txt:\n${FORMS['base64 -w 60']}done\n`), true);
  assert.strictEqual(looksEncoded(`$ xxd notes.txt\n${FORMS.xxd}exit 0\n`), true);
});

test('the output of everyday commands is not held', async () => {
  const { looksEncoded } = await load();
  const PLAIN = {
    'ls -la': 'total 48\ndrwxr-xr-x  5 anna anna 4096 Dec 26 02:20 .\ndrwxr-xr-x 31 anna anna 4096 Dec 25 18:02 ..\n-rw-r--r--  1 anna anna  220 Dec 20 10:11 .bash_logout\n'
      + '-rw-r--r--  1 anna anna 3771 Dec 20 10:11 .bashrc\ndrwx------  2 anna anna 4096 Dec 21 09:00 .cache\n-rw-r--r--  1 anna anna  807 Dec 20 10:11 .profile\n',
    'git log': 'commit 1a0dffa3b6c1e0f9d2a4c5b6e7f8091a2b3c4d5e\nAuthor: Anna <anna@example.com>\nDate:   Fri Dec 26 01:53:00 2026 +0100\n\n    A paired device can now be a computer of a chat\n\n'
      + 'commit c34e03c9f8e7d6c5b4a3928170615243f5e6d7c8\nAuthor: Anna <anna@example.com>\nDate:   Thu Dec 25 23:10:00 2026 +0100\n\n    Settings gets a section Paired devices\n',
    'git log --oneline': '1a0dffa A paired device can now be a computer of a chat\nc34e03c Settings gets a section Paired devices\n7c94060 A new pairing code comes with the time\n4dd8f84 Paired devices: the client for Linux\n',
    'ps aux': 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\nroot           1  0.0  0.1 167516 11812 ?        Ss   Dec25   0:03 /sbin/init splash\n'
      + 'root           2  0.0  0.0      0     0 ?        S    Dec25   0:00 [kthreadd]\nanna        4821  1.2  2.3 2853120 190732 ?     Sl   09:12   1:40 /usr/lib/firefox/firefox\n',
    'env (names)': 'SHELL\nSESSION_MANAGER\nQT_ACCESSIBILITY\nCOLORTERM\nXDG_CONFIG_DIRS\nXDG_MENU_PREFIX\nGNOME_DESKTOP_SESSION_ID\nLANGUAGE\nDBUS_SESSION_BUS_ADDRESS\n',
    'seq 1 200 | xargs': Array.from({ length: 200 }, (_, i) => i + 1).join(' ') + '\n',
    'df -h': 'Filesystem      Size  Used Avail Use% Mounted on\ntmpfs           1.6G  2.1M  1.6G   1% /run\n/dev/nvme0n1p2  468G  201G  244G  46% /\ntmpfs           7.8G   84M  7.7G   2% /dev/shm\n',
    'UUIDs': '3b241101-e2bb-4255-8caf-4136c566a962\n0e9a1c2d-7b3f-4c4e-9d5a-6f7e8a9b0c1d\n5f6e7d8c-9b0a-4f1e-8d2c-3b4a5c6d7e8f\n9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d\n',
    'README': '# Sleutel\n\nA self-hosted AI chat with a sandbox computer. It runs on your own server, and your chats stay there.\n\n## Paired devices\n\nYour own computers and phones can be paired with Sleutel.\n',
    'CamelCase names': 'BabelPluginTransformRuntime2024\nReactDomServerRendererLegacy18\nTypeScriptLanguageServerHost52\n',
    'numbers in a table': '10 20 30 40 50 60 70 80 90 11 12 13 14 15 16 17\n18 19 21 22 23 24 25 26 27 28 29 31 32 33 34 35\n36 37 38 39 41 42 43 44 45 46 47 48 49 51 52 53\n',
    'words of hex letters': 'a bad bed: add a dead face, a cafe, decaf beef fed to a deaf babe, a faded cab, bead, bee, dab, dad, ebb, fab, fee, cede, deface, accede, faced, decade\n',
    'a table with dashes': 'Name                 Size\n-------------------- ----\nnotes.txt            1203\nplan.md               880\n',
  };
  for (const [what, text] of Object.entries(PLAIN)) assert.strictEqual(looksEncoded(text), false, what);
  // Hashes stay held, as they were: the mask cannot tell a hash from the hex of a private text.
  assert.strictEqual(looksEncoded('3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b  notes.txt\n'), true, 'sha256sum');
});

// A line typed in Sleutel's terminal on a paired device (design device-control P3c): what came back as the terminal shows
// it. The output as printed, then a line each for what the person should know (the exit code, a time limit, output cut
// off, programs left running, values hidden); a refusal as the line under the step of the model's command says it.
test('what the terminal shows of a device\'s answer: the output and its lines, or why it did not run', async () => {
  const { terminalOf } = await load();
  const words = { shown: 'Desk', at: t => 'at ' + t };
  const done = (output, more = {}) => ({ status: 'done', decision: 'once', output: { exit: 0, ms: 3, ...output }, ...more });
  assert.deepStrictEqual(terminalOf(done({ text: 'ran ls\n' }), words), { text: 'ran ls\n', lines: [] });
  assert.deepStrictEqual(terminalOf(done({ text: 'no newline' }), words), { text: 'no newline\n', lines: [] }, 'the next line starts on a line of its own');
  assert.deepStrictEqual(terminalOf(done({ text: '', exit: 3 }), words), { text: '', lines: ['exit code 3'] });
  assert.deepStrictEqual(terminalOf(done({ text: 'half\n', exit: 124, timedOut: true }), words), { text: 'half\n', lines: ['stopped: it took longer than 90 seconds'] });
  assert.deepStrictEqual(terminalOf(done({ text: 'a lot\n', clipped: true, left: 2, hidden: 1, binary: true }), words),
    { text: 'a lot\n', lines: ['the output was cut off on the device', '2 programs it started are still running on “Desk”', '1 value hidden on the device', 'What it printed is not all text'] });
  // Not run: the words under the step of a model's command, which say why without naming more than the terminal does.
  assert.deepStrictEqual(terminalOf({ status: 'denied', decision: null }, words), { text: '', lines: ['You did not allow it on the device'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'off' }, words), { text: '', lines: ['Running commands is off on that device'] });
  assert.deepStrictEqual(terminalOf({ status: 'timeout' }, words), { text: '', lines: ['Nobody answered the question on the device'] });
  assert.deepStrictEqual(terminalOf({ status: 'offline', seen: 5 }, words), { text: '', lines: ['Not connected to Sleutel (last seen at 5)'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'paused-all' }, words), { text: '', lines: ['All your paired devices are paused in Sleutel\'s settings'] });
  assert.deepStrictEqual(terminalOf({ status: 'refused', reason: 'refused-by-os', os: 'linux', words: 'the portal said no' }, words), { text: '', lines: ['Refused by the desktop: the portal said no'] });
  assert.deepStrictEqual(terminalOf({ status: 'stopped' }, words), { text: '', lines: ['Stopped on the device'] });
  assert.deepStrictEqual(terminalOf(null, words), { text: '', lines: ['The device did not run it'] }, 'an answer it cannot read');
});
