'use strict';
// The rules of a backup of everything (web/app/core/backup-file.js), checked without a browser: the names and paths in
// its zip, what of a chat goes in it and how its files are laid out, what of the settings goes in it and what never
// does, which attached files stay out of a backup that would be too large, the manifest and the words it is said in.
//   node --test test/unit/backup-file.test.js
const test = require('node:test'), assert = require('node:assert');
const crypto = require('crypto'), fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'backup-file.js');
const load = () => import(pathToFileURL(FILE));
const KiB = 1024, MiB = 1024 * KiB;
const copy = v => JSON.parse(JSON.stringify(v));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const STAND_IN = /^<file [^>]*>\[This is a binary file\. /;           // web/app/core/stored-rules.js
const b64 = (n, fill = 7) => Buffer.alloc(n, fill).toString('base64');

test('the module needs no page: it reads neither the screen nor the storage, and imports only core rules', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /(?<!['"])\b(document|window|localStorage)\b(?!['"])/);          // 'document' is also a kind of block
  const imports = [...src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.ok(imports.length > 0);
  for (const f of imports) assert.ok(['./stored-rules.js', './providers.js', './secrets.js', './seal.js'].includes(f), `imports ${f}`);
  await load();
});

/* ---- names and paths (note 3) ---- */

test('folders are plain ASCII of a-z, 0-9 and dashes, whatever the title, and a folder that is taken gets -2 and -3', async () => {
  const { folderOf, projectFolderOf } = await load();
  const taken = new Set();
  const titles = ['Ünïcödé Café notes', 'v1.2_Notes..final', '...', '', '../../etc/passwd', 'C:\\Windows\\System32', '日本語', 'A'.repeat(200), '_hidden', '-dash-', 'a/b\\c:d'];
  for (const title of titles) {
    const f = folderOf({ id: 'Ab_Cd.ef/gh-12345', title }, taken);
    assert.match(f, /^[a-z0-9][a-z0-9-]{0,79}$/, `${JSON.stringify(title)} gave ${f}`);
    assert.ok(!f.includes('..') && !/[/\\:._]/.test(f), f);
  }
  assert.strictEqual(folderOf({ id: 'chat-1234', title: 'Ünïcödé Café' }, new Set()), 'unicode-cafe-chat-123');
  assert.strictEqual(folderOf({ id: 'chat-1234', title: '日本語' }, new Set()), 'chat-chat-123');
  assert.strictEqual(folderOf({ id: '', title: '' }, new Set()), 'chat-x');
  assert.strictEqual(folderOf({ id: 'k1', title: 'v1.2_Notes' }, new Set()), 'v1-2-notes-k1');
  const twice = new Set(), same = { id: 'abc12345xyz', title: 'Garden' };
  assert.deepStrictEqual([folderOf(same, twice), folderOf(same, twice), folderOf(same, twice)], ['garden-abc12345', 'garden-abc12345-2', 'garden-abc12345-3']);
  assert.strictEqual(projectFolderOf({ id: 'p-1', name: '' }, new Set()), 'project-p-1');
  assert.strictEqual(projectFolderOf({ id: 'p-1', name: 'My Garden!' }, new Set()), 'my-garden-p-1');
});

test('file names keep their extension, lose every separator, and never start with a dot, a dash or an underscore', async () => {
  const { fileNameOf, isPath } = await load();
  const cases = [
    [1, 'Photo.PNG', '1-photo.png'], [2, '../../x.pdf', '2-x.pdf'], [3, 'résumé final.docx', '3-resume-final.docx'], [4, '', '4-file'],
    [5, '.....', '5-file'], [6, '_secret.txt', '6-secret.txt'], [7, 'a:b.csv', '7-a-b.csv'], [8, 'archive.tar.gz', '8-archive.tar.gz'],
    [9, 'name.abcdefghijkl', '9-name'], [10, 'C:\\Users\\me\\notes.md', '10-notes.md'], [11, '日本語.txt', '11-file.txt'], [12, '-x-.y-', '12-x.y'], [13, 'x.tar-gz', '13-x'],
  ];
  for (const [n, name, want] of cases) {
    const got = fileNameOf(n, name);
    assert.strictEqual(got, want, name);
    assert.ok(isPath(`files/chat-x/${got}`), got);
  }
  // The text of a project file goes in as a .txt, unless it is one already.
  assert.strictEqual(fileNameOf(1, 'notes', { text: true }), '1-notes.txt');
  assert.strictEqual(fileNameOf(2, 'report.pdf', { text: true }), '2-report.pdf.txt');
  assert.strictEqual(fileNameOf(3, 'a.TXT', { text: true }), '3-a.txt');
  for (let n = 1; n < 30; n++) {
    const name = fileNameOf(n, String.fromCharCode(32 + n).repeat(n) + '.' + 'é'.repeat(n % 12) + '..' + '_'.repeat(n));
    assert.match(name, /^[1-9][0-9]{0,4}-[a-z0-9][a-z0-9._-]{0,99}$/, name);
    assert.ok(!name.includes('..'), name);
  }
});

test('isPath takes only the paths a backup makes', async () => {
  const { isPath, PATH } = await load();
  assert.ok(PATH instanceof RegExp);
  for (const p of ['files/chat-x/1-a.png', 'projects/garden-p1/2-notes.txt', 'files/a/99999-z']) assert.ok(isPath(p), p);
  for (const p of ['../x', 'files/../1-a', 'files/a/1-..', 'files/a/1-a..b', 'files/A/1-a', 'files/a/0-a', 'files/a/1-.a', 'files/-a/1-a', 'chats/a.md', 'files/a/b/1-a',
    'files/a/123456-a', 'manifest.json', '/files/a/1-a', 'files/a/1-a\n', 'files/' + 'a'.repeat(81) + '/1-a', 'files/a/1-' + 'a'.repeat(101), 1, null, undefined]) assert.ok(!isPath(p), String(p));
  assert.ok(!isPath('files/' + 'a'.repeat(80) + '/1-' + 'a'.repeat(100) + 'x'.repeat(30)));
});

/* ---- a chat as it goes into a backup (note 5) ---- */

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), PDF = Buffer.from('%PDF-1.4 a tiny pdf'), CHART = Buffer.alloc(300, 9);
const MEMO_HEAD = '<file name="memo.docx" note="text extracted from the original file">';
const blocks = () => ({
  photo: { type: 'image', fileName: 'photo.png', upId: 'u-photo', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } },
  pdf: { type: 'document', fileName: 'report.pdf', fileRef: 'r1', upId: 'u-pdf', localText: 'The text of the PDF', namesRead: true, source: { type: 'base64', media_type: 'application/pdf', data: PDF.toString('base64') } },
  memo: { type: 'text', fileName: 'memo.docx', text: `${MEMO_HEAD}\nHello memo, with ümlauts\n</file>` },
  plain: { type: 'text', fileName: 'notes.md', text: '# Notes without a line that names them' },
  binary: { type: 'text', fileName: 'tool.exe', text: '<file name="tool.exe" type="application/x-msdownload" size="1 kB">[This is a binary file. Its contents cannot be shown to you; only its name, type and size are known.]</file>' },
  stored: { type: 'text', fileName: 'big.png', text: '<file name="big.png" type="image/png" size="293 kB">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>',
    stored: { v: 1, chat: 'chat-abc1', fid: 'F'.repeat(22), kind: 'image', media_type: 'image/png', size: 300000, part: 65536, key: 'k'.repeat(43), sha: '0'.repeat(64) } },
  web: { type: 'text', fileName: 'https://example.com/', web: true, text: '<web_page url="https://example.com/">\nA page\n</web_page>' },
  dropped: { type: 'text', text: '[Attachment "old.png" was not kept in storage]', fileName: 'old.png', dropped: true },
  inline: { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } },
  chart: { type: 'image', fileName: 'chart.png', source: { type: 'base64', media_type: 'image/png', data: CHART.toString('base64') } },
});
const sampleChat = () => {
  const b = blocks();
  return { id: 'chat-abc1', title: 'Garden plans', createdAt: 1, updatedAt: 2, labels: ['home'], projectId: 'p1', maskWords: ['Peeters'],
    messages: [
      { role: 'user', content: [b.photo, { type: 'text', text: 'Look at this' }] },
      { role: 'user', content: [b.pdf, b.memo, b.plain] },
      { role: 'user', content: [b.binary, b.stored, b.web, b.dropped, { type: 'text', text: 'And these' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'A reply' }, b.inline], provider: 'anthropic', model: 'claude-haiku-5-5',
        versions: [[{ role: 'assistant', content: [{ type: 'text', text: 'An earlier reply' }, b.chart] }]], vi: 0 },
    ] };
};

test('toBackupChat: each attached picture, PDF and text goes into the zip, and its block becomes a line that names it there', async () => {
  const { toBackupChat, isPath } = await load();
  const chat = sampleChat(), before = copy(chat);
  const { chat: out, files } = await toBackupChat(chat, 'garden-plans-chat-abc');
  assert.deepStrictEqual(chat, before, 'the chat given is not changed');
  const m = out.messages;
  const lines = { photo: m[0].content[0], pdf: m[1].content[0], memo: m[1].content[1], plain: m[1].content[2], chart: m[3].versions[0][0].content[1] };
  for (const [what, l] of Object.entries(lines)) {
    assert.strictEqual(l.type, 'text', what);
    assert.match(l.text, STAND_IN, what);
    assert.ok(l.text.includes(`as ${l.inBackup.path}.]`), `${what}: the line names its place: ${l.text}`);
    assert.ok(!('source' in l) && !('localText' in l) && !('namesRead' in l), what);
    assert.ok(isPath(l.inBackup.path) && l.inBackup.path.startsWith('files/garden-plans-chat-abc/'), l.inBackup.path);
    const f = files.find(x => x.path === l.inBackup.path);
    assert.ok(f, `${what}: its file is in the list`);
    assert.strictEqual(l.inBackup.size, f.bytes.length, what);
    assert.strictEqual(l.inBackup.sha, sha(f.bytes), what);
    assert.strictEqual(l.inBackup.kind, f.kind, what);
    assert.strictEqual(l.inBackup.media_type, f.media_type, what);
  }
  assert.strictEqual(lines.photo.text, `<file name="photo.png" type="image/png" size="1 kB">[This is a binary file. It is in the Sleutel backup it came from, as ${lines.photo.inBackup.path}.]</file>`);
  assert.deepStrictEqual(files.map(f => [f.kind, f.media_type, f.bytes.length]), [
    ['image', 'image/png', PNG.length], ['document', 'application/pdf', PDF.length], ['text', 'text/plain', Buffer.byteLength('Hello memo, with ümlauts')],
    ['text', 'text/plain', Buffer.byteLength('# Notes without a line that names them')], ['image', 'image/png', CHART.length]]);
  assert.deepStrictEqual(Buffer.from(files[0].bytes), PNG);
  assert.deepStrictEqual(Buffer.from(files[1].bytes), PDF);
  assert.strictEqual(Buffer.from(files[2].bytes).toString('utf8'), 'Hello memo, with ümlauts', 'a text holds what is between its first line and its end');
  assert.deepStrictEqual(Buffer.from(files[4].bytes), CHART);
  assert.strictEqual(new Set(files.map(f => f.path)).size, files.length, 'each file has a path of its own');
  // What the block had besides its file stays on its line; the text of a PDF read here and the mark of the mask go along.
  assert.deepStrictEqual([lines.photo.upId, lines.pdf.fileRef, lines.pdf.upId], ['u-photo', 'r1', 'u-pdf']);
  assert.deepStrictEqual([lines.pdf.inBackup.localText, lines.pdf.inBackup.namesRead], ['The text of the PDF', true]);
  assert.strictEqual(lines.memo.inBackup.head, MEMO_HEAD);
  assert.ok(!('head' in lines.plain.inBackup), 'a text without the line that names it has no head');
  assert.ok(!('head' in lines.photo.inBackup) && !('localText' in lines.photo.inBackup) && !('namesRead' in lines.photo.inBackup));
  // A file the services cannot read, a reference to the server, a page read from the web, the line of a file this browser
  // could not keep and a picture of a reply stay as they were.
  const b = blocks();
  assert.deepStrictEqual([m[2].content[0], m[2].content[1], m[2].content[2], m[2].content[3], m[3].content[1]], [b.binary, b.stored, b.web, b.dropped, b.inline]);
  // Nothing else of the chat changed.
  const put = copy(out);
  put.messages[0].content[0] = before.messages[0].content[0];
  put.messages[1].content = before.messages[1].content;
  put.messages[3].versions[0][0].content[1] = before.messages[3].versions[0][0].content[1];
  assert.deepStrictEqual(put, before);
});

test('toBackupChat: a chat without attached files comes back as it is, with no files', async () => {
  const { toBackupChat } = await load();
  const chat = { id: 'c1', title: 'Plain', messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }, { role: 'user', content: 'old text' }, null] };
  const { chat: out, files } = await toBackupChat(chat, 'plain-c1');
  assert.deepStrictEqual(out, chat);
  assert.deepStrictEqual(files, []);
});

test('toBackupChat: a name with quotes and brackets is written in the line as the reference of a stored file writes it', async () => {
  const { toBackupChat } = await load();
  const chat = { id: 'c1', title: 'x', messages: [{ role: 'user', content: [{ type: 'image', fileName: 'a "b" <c>&.png', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } }] }] };
  const { chat: out } = await toBackupChat(chat, 'x-c1');
  const l = out.messages[0].content[0];
  assert.ok(l.text.startsWith('<file name="a &quot;b&quot; &lt;c&gt;&amp;.png" type="image/png" size="1 kB">'), l.text);
  assert.match(l.text, STAND_IN);
  assert.strictEqual(l.fileName, 'a "b" <c>&.png');
});

/* ---- the settings (note 7) ---- */

test('settingsPart: the settings without a key, a token, a password or anything this device keeps for itself', async () => {
  const { settingsPart } = await load();
  const S = {
    keys: { openai: 'KEY-MARKER-1', own_box: 'KEY-MARKER-2' }, localKey: 'LOCALKEY-MARKER', name: 'Ada', system: 'Be brief', prices: 'gpt: 1', localUrl: 'http://localhost:11434/v1',
    theme: 'light', look: { font: 'serif', size: 17 }, memory: { on: true, items: [{ id: 'm1', text: 'Likes ferns', at: 1 }] },
    prompts: [{ id: 'p1', name: 'summary', text: 'Sum it up' }], skills: [{ id: 's1', name: 'Reviewer', instructions: 'Review', on: true }],
    connectors: [{ id: 'k1', name: 'Calendar', url: 'https://mcp.example.com/mcp', token: 'TOKEN-MARKER', on: true }],
    council: { on: false, rounds: 2, agents: [{ id: 'a1', name: 'Critic', role: 'Finds faults', model: '' }] },
    sandbox: { on: true, internet: true, envs: [{ id: 'e1', name: 'Build box', packages: [] }] },
    services: [{ id: 'own-box', name: 'Box', base: 'https://box.example.com/v1' }], mask: { on: true, words: ['Peeters'], detect: true },
    passwords: { items: [{ id: 'w1', name: 'Bank', pass: 'PASSWORD-MARKER' }], gone: [] }, maskSeen: { t1: ['SEEN-MARKER'] }, asides: [{ id: 'x1', value: 'ASIDE-MARKER' }],
    lock: { salt: 'LOCK-MARKER' }, lockEnd: 'LOCKEND-MARKER', models: { openai: ['MODELS-MARKER'] }, spend: { days: { 'MARKER-day': 1 } }, provider: 'openai', model: 'gpt-6',
  };
  const before = copy(S), part = settingsPart(S), json = JSON.stringify(part);
  assert.deepStrictEqual(S, before, 'the settings themselves are not changed');
  assert.doesNotMatch(json, /MARKER/, json);
  assert.deepStrictEqual(part, {
    version: 1, name: 'Ada', system: 'Be brief', prices: 'gpt: 1', localUrl: 'http://localhost:11434/v1', theme: 'light', look: { font: 'serif', size: 17 },
    memory: [{ id: 'm1', text: 'Likes ferns', at: 1 }], prompts: [{ id: 'p1', name: 'summary', text: 'Sum it up' }],
    skills: [{ id: 's1', name: 'Reviewer', instructions: 'Review', on: true }], connectors: [{ id: 'k1', name: 'Calendar', url: 'https://mcp.example.com/mcp', on: true }],
    agents: [{ id: 'a1', name: 'Critic', role: 'Finds faults', model: '' }], environments: [{ id: 'e1', name: 'Build box', packages: [] }],
    services: [{ id: 'own-box', name: 'Box', base: 'https://box.example.com/v1' }], hide: ['Peeters'],
  });
  part.memory[0].text = 'changed'; part.connectors[0].name = 'changed';
  assert.deepStrictEqual(S, before, 'the part is a copy');
  // What is not there stays out.
  assert.deepStrictEqual(settingsPart({ keys: { openai: 'KEY-MARKER' }, theme: 'dark', name: '' }), { version: 1, theme: 'dark' });
});

/* ---- which attached files go in (note 10) ---- */

const ref = (chat, fid, size, name) => ({ type: 'text', fileName: name, text: `<file name="${name}" type="image/png" size="1 MB">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>`,
  stored: { v: 1, chat, fid: fid.padEnd(22, 'x'), kind: 'image', media_type: 'image/png', size, part: 8 * MiB, key: 'k'.repeat(43) } });

test('pickFiles: while the files are over the limit the largest references stay out; an inline file always goes in', async () => {
  const { pickFiles, FILES_MAX, FILE_MAX } = await load();
  assert.strictEqual(FILES_MAX, 500 * MiB);
  assert.strictEqual(FILE_MAX, 200 * MiB);
  const big = ref('chat-big1', 'b190', 190 * MiB, 'big.png'), small = ref('chat-big1', 'b300k', 300 * KiB, 'small.png');
  const inline = { type: 'image', fileName: 'here.png', source: { type: 'base64', media_type: 'image/png', data: b64(1000) } };
  const chats = [
    { id: 'chat-big1', title: 'Big files', messages: [{ role: 'user', content: [big, ref('chat-big1', 'b150', 150 * MiB, 'mid.png'), small] },
      { role: 'assistant', content: [{ type: 'text', text: 'x' }], versions: [[{ role: 'assistant', content: [small] }]], vi: 0 }] },
    { id: 'chat-two2', title: 'Two', messages: [{ role: 'user', content: [ref('chat-two2', 'b100', 100 * MiB, 'a.png'), ref('chat-two2', 'b80', 80 * MiB, 'b.png'), inline] }] },
  ];
  const before = copy(chats), p = pickFiles(chats);
  assert.deepStrictEqual(chats, before);
  assert.strictEqual(p.total, 520 * MiB + 300 * KiB + 1000, 'a file referred to twice counts once');
  assert.deepStrictEqual(p.out.map(x => [x.chat, x.file, x.size]), [['Big files', 'big.png', 190 * MiB]]);
  assert.strictEqual(p.outSize, 190 * MiB);
  assert.ok(p.skip(big) && !p.skip(small) && !p.skip(inline) && !p.skip(chats[1].messages[0].content[0]));
  // Under the limit nothing stays out; with a small limit every reference does, and the inline file still goes in.
  assert.deepStrictEqual(pickFiles(chats, 600 * MiB).out, []);
  const tight = pickFiles(chats, 500);
  assert.deepStrictEqual(tight.out.map(x => x.file), ['big.png', 'mid.png', 'a.png', 'b.png', 'small.png']);
  assert.ok(!tight.skip(inline));
  assert.strictEqual(tight.outSize, 520 * MiB + 300 * KiB);
});

test('the line of the Download dialog says how much stays out, and the toast at the end which files could not be fetched', async () => {
  const { overLine, doneLine, sizeWords } = await load();
  assert.deepStrictEqual([sizeWords(500 * MiB), sizeWords(1.3 * 1024 * MiB), sizeWords(830 * MiB), sizeWords(300 * KiB)], ['500 MB', '1.3 GB', '830 MB', '300 kB']);
  assert.strictEqual(overLine({ total: 1.3 * 1024 * MiB, out: Array(12).fill({}), outSize: 830 * MiB }),
    'Your attached files take 1.3 GB. A backup holds at most 500 MB of them: the 12 largest (830 MB) stay out, and the backup names them.');
  assert.strictEqual(overLine({ total: 570 * MiB, out: [{}], outSize: 190 * MiB }),
    'Your attached files take 570 MB. A backup holds at most 500 MB of them: the largest (190 MB) stays out, and the backup names it.');
  assert.strictEqual(overLine({ total: 400 * MiB, out: [], outSize: 0 }), '');
  assert.strictEqual(doneLine([]), 'Backup downloaded');
  assert.strictEqual(doneLine(['a.pdf']), 'Backup downloaded. 1 file could not be fetched from the Sleutel server, so the backup names it as missing: a.pdf.');
  assert.strictEqual(doneLine(['a.pdf', 'b.png']), 'Backup downloaded. 2 files could not be fetched from the Sleutel server, so the backup names them as missing: a.pdf and b.png.');
  assert.strictEqual(doneLine([], { tasks: false }), 'Backup downloaded. Your scheduled tasks could not be read from the server, so they are not in the backup.');
  assert.strictEqual(doneLine(['a.pdf'], { tasks: false }), 'Backup downloaded. 1 file could not be fetched from the Sleutel server, so the backup names it as missing: a.pdf. ' +
    'Your scheduled tasks could not be read from the server, so they are not in the backup.');
});

test('namesOf joins names as a sentence does', async () => {
  const { namesOf } = await load();
  assert.deepStrictEqual([namesOf([]), namesOf(['a']), namesOf(['a', 'b']), namesOf(['a', 'b', 'c']), namesOf(['a', 'b', 'c', 'd']), namesOf(['a', 'b', 'c', 'd', 'e'])],
    ['', 'a', 'a and b', 'a, b and c', 'a, b, c and 1 more', 'a, b, c and 2 more']);
});

/* ---- the manifest and the README (note 4) ---- */

test('manifestOf: the size and sha-256 of every part, the files left out, and a fingerprint of the account, never its address', async () => {
  const { manifestOf } = await load();
  const enc = s => new TextEncoder().encode(s);
  const parts = { 'chats.json': enc('{"chats":[]}'), 'settings.json': enc('{"version":1,"name":"Ädä"}') };
  const missing = [{ chat: 'T'.repeat(300), file: 'f'.repeat(300), size: 5, why: 'over-limit' }, { chat: 'Two', file: 'b.png', size: 7, why: 'not-fetched' }];
  const counts = { chats: 2, attachments: 3, projects: 1, projectFiles: 1, tasks: 0 };
  const m = await manifestOf({ madeAt: 1766757900000, acct: '', counts, parts, missing });
  assert.deepStrictEqual(m, { app: 'sleutel', kind: 'backup', version: 1, madeAt: 1766757900000, account: '', counts, sealed: false,
    parts: { 'chats.json': { size: 12, sha: sha(parts['chats.json']) }, 'settings.json': { size: parts['settings.json'].length, sha: sha(parts['settings.json']) } },
    missing: [{ chat: 'T'.repeat(200), file: 'f'.repeat(255), size: 5, why: 'over-limit' }, { chat: 'Two', file: 'b.png', size: 7, why: 'not-fetched' }] });
  const mine = await manifestOf({ madeAt: 1, acct: ' Ada@Example.com ', counts, parts: {}, missing: [] });
  assert.strictEqual(mine.account, sha(Buffer.from('sleutel-account:ada@example.com')).slice(0, 16));
  assert.doesNotMatch(JSON.stringify(mine), /@|example/i);
});

test('README says what each part holds, that the file is readable, and how to restore it', async () => {
  const { README } = await load();
  assert.strictEqual(README('26 December 2026'), [
    'A backup of Sleutel, made on 26 December 2026.',
    'chats.json: your chats; chats/: each chat as Markdown; files/: the files attached to them.',
    'projects.json and projects/: your projects and the text of their files.',
    'settings.json: your settings, without keys or passwords. tasks.json: your scheduled tasks.',
    'secrets.sealed.json, when it is here: your keys and passwords, encrypted with the passphrase you chose.',
    'Everything else in this file is readable: keep it somewhere safe.',
    'To restore it: Settings › Data controls › Restore from backup.',
    ''].join('\n'));
});
