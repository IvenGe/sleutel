'use strict';
// Attached files the AI services cannot read (audio, video, programs): the sandbox and Python get their bytes
// (features/python.js runFiles), but those stay with the page they were attached in (ui/attachments.js keptBytes) and
// never go into a chat that is kept: not in the storage of this browser, not in its vault, not on the server. So such a
// file of a few MB does not push the PDFs of the other chats out of this browser, nor stop its vault from being written;
// after the page is loaded again it does not come along any more, and the model and the step say so. And what the
// step of a command says when the reply is stopped while the command waits (sandbox/tool.js, ui/steps.js). The sandbox
// on the server is stood in for here; no runner is needed. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/attached-bytes.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
// What the page asks of the sandbox on the server, answered here. answers: what the next requests to run get, in turn
// (a function gets the request, and may wait); after them every command prints "done".
const SANDBOX = { images: [{ key: 'base', title: 'Base' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], features: ['packages', 'workdir'], defaults: {}, limits: {}, sandboxes: [] };
const DONE = { env: 'default', box: 'stand-in', gen: 'g1', up: 'u1', stdout: 'done\n', stderr: '', exit: 0, ms: 5, files: [] };
const runs = [];
let answers = [];
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  await page.route('**/api/sandbox/status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(SANDBOX) }));
  await page.route('**/api/sandbox/run', async r => {
    const body = r.request().postDataJSON(); runs.push(body);
    const next = answers.length ? answers.shift() : DONE, answer = typeof next === 'function' ? await next(body) : next;
    try { await r.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) }); } catch { /* the page gave up on it */ }
  });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'never'; S.autoTitle = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const sent = () => app.model.requests.filter(r => r.stream);
const results = () => sent().pop().results;                       // what the model got back from the last round of commands
const ok = out => `exit code: 0\n--- stdout ---\n${out}\n--- stderr ---\n`;
const chatId = () => ui.sl(() => window.__sl.current().id);
const idle = () => page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 60000, polling: 50 });
// Sends a message; ask also waits until its reply has ended, however it ended.
async function say(text) {
  const n = await page.locator('.msg-assistant').count();
  await ui.say(text);
  await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 });
}
async function ask(text) { await say(text); await idle(); }
// The command steps of the last reply: the name of the row, the line under the command, and the note of the step.
const steps = () => page.locator('.msg-assistant').last().evaluate(m => {
  const t = (e, s) => { const x = e.querySelector(s); return x ? x.textContent : ''; };
  return [...m.querySelectorAll('.step')].filter(s => s.querySelector('.cmd-in')).map(s => ({ label: t(s, '.step-row .step-label'), exit: t(s, '.cmd-exit'), note: t(s, '.cmd-note') }));
});
const attach = async (...files) => {
  const n = await page.locator('#chips .chip').count();
  await page.setInputFiles('#file', files);
  await page.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + files.length);
};
const until = async (what, check, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(100); } };

// What this browser keeps of its chats (core/local.js): how long it is, and of every chat with files whether it was
// shortened, and for each file its kind ('stored' for one kept on the Sleutel server, core/stored.js), whether its
// bytes are kept (in the chat, or on the server by the reference in it), and whether it was left out.
const keptChats = () => page.evaluate(async () => {
  const { LS_CHATS } = await import('/app/core/storage.js'), raw = localStorage.getItem(LS_CHATS) || '[]';
  const files = c => c.messages.flatMap(m => (m.content || []).filter(b => b.fileName).map(b => [b.fileName, b.stored ? 'stored' : b.type, !!(b.source && b.source.data) || !!b.stored, !!b.dropped]));
  return { size: raw.length, chats: JSON.parse(raw).filter(c => files(c).length).map(c => ({ slim: !!c._slim, files: files(c) })) };
});
const PDF = Buffer.from('%PDF-1.4\n%' + 'x'.repeat(300000) + '\n%%EOF\n');

test('a file of a few MB that the services cannot read leaves the PDF of another chat in the storage of this browser', async () => {
  await page.click('#newChat');
  await attach({ name: 'report.pdf', mimeType: 'application/pdf', buffer: PDF });
  await ask('say: Got the report.');
  await page.click('#newChat');
  await attach({ name: 'voice.m4a', mimeType: 'audio/mp4', buffer: crypto.randomBytes(4.5e6) });
  await ask('say: Got the recording.');
  // Both chats are kept whole: the PDF with its bytes (or, once the Sleutel server has its copy, the reference to it),
  // the recording as the line that stands in for it, without bytes (or, once the server has it too, its reference).
  const kept = await until('both chats in the storage of this browser', async () => { const k = await keptChats(); return k.chats.length === 2 && k; });
  assert.deepEqual(kept.chats.map(c => c.files[0][0]).sort(), ['report.pdf', 'voice.m4a']);
  for (const c of kept.chats) {
    const pdf = c.files[0][0] === 'report.pdf';
    if (pdf) assert.ok(['document', 'stored'].includes(c.files[0][1]), c.files[0][1]);
    const voice = c.files[0][1] === 'stored' ? ['voice.m4a', 'stored', true, false] : ['voice.m4a', 'text', false, false];
    assert.deepEqual(c, { slim: false, files: [pdf ? ['report.pdf', c.files[0][1], true, false] : voice] });
  }
  assert.ok(kept.size < 1e6, `the recording is not in it (${kept.size} characters)`);
});

test('with encryption on, the vault of this browser is still written after such a file, with the chats after it', async () => {
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  try {
    await page.click('#newChat'); await ask('say: Before the recording.');
    await page.click('#newChat');
    await attach({ name: 'memo.m4a', mimeType: 'audio/mp4', buffer: crypto.randomBytes(4.5e6) });
    await ask('say: With the recording.');
    await page.click('#newChat'); await ask('say: After the recording.');
    // What the vault holds, opened with the key of the page: every chat, also the one after the recording.
    const vault = () => page.evaluate(async () => {
      const { unseal } = await import('/app/core/seal.js'), { LS_VAULT } = await import('/app/core/vault.js');
      const v = JSON.parse(localStorage.getItem(LS_VAULT) || 'null');
      if (!v || !window.__sl.app.vaultKey) return null;
      const data = await unseal(v, window.__sl.app.vaultKey);
      return { size: localStorage.getItem(LS_VAULT).length, said: data.chats.map(c => ((c.messages[0] || {}).content || []).filter(b => b.type === 'text' && !b.fileName).map(b => b.text).join('')) };
    });
    const v = await until('the chat after the recording in the vault', async () => { const x = await vault(); return x && x.said.includes('say: After the recording.') && x; });
    assert.ok(['say: Before the recording.', 'say: With the recording.'].every(t => v.said.includes(t)), v.said.join(' | '));
    assert.ok(v.size < 2e6, `the recording is not in it (${v.size} characters)`);
    for (const full of ['Browser storage is full. Export and delete old chats to keep saving.', 'Browser storage is full; your latest changes are only in this tab until they reach the server.']) assert.notEqual(await page.locator('#toast').textContent(), full);
  } finally {
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await page.click('#lockRow button:has-text("Turn encryption off")'); await page.click('#cfYes');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
    await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  }
});

const BYTES = Buffer.from([0, 1, 2, 3, 0, 255, 254, 0, 0, 7]);
test('the sandbox gets the bytes of such a file from the page it was attached in; loaded again, the model and the step say they did not come along', async () => {
  await page.click('#newChat');
  await attach({ name: 'clip.m4a', mimeType: 'audio/mp4', buffer: BYTES });
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files, [{ name: 'clip.m4a', b64: BYTES.toString('base64') }]);
  assert.deepEqual(results(), [ok('done\n')]);
  // Its bytes are nowhere in the chat, so neither in what this browser or the server keeps of it.
  assert.equal((await ui.sl(() => JSON.stringify(window.__sl.current()))).includes(BYTES.toString('base64')), false);
  const id = await chatId();
  await ui.reload();
  await ui.sl(i => window.__sl.openChat(i), id);
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files, []);
  assert.deepEqual(results(), ['Note: this browser no longer has the contents of clip.m4a, so it did not come along to /workspace/data. If you need it and it is not there from before, ask the user to attach it again.\n' + ok('done\n')]);
  assert.deepEqual((await steps()).map(s => s.note), ['Not sent along, as this browser no longer has the file: clip.m4a']);
  // Said once: the next command of the chat is not told again.
  await ask('run: ls /workspace/data');
  assert.deepEqual(results(), [ok('done\n')]);
  assert.deepEqual((await steps()).map(s => s.note), ['']);
});

// The next request to run is held until the test lets it go; it then gets a plain answer, which nobody reads.
function holdNext() {
  let release, came;
  const arrived = new Promise(r => { came = r; }), gate = new Promise(r => { release = r; });
  return { arrived, release, answer: async () => { came(); await gate; return DONE; } };
}
test('Stop while the extra packages are installed: the command never ran, and its step says so', async () => {
  await page.click('#newChat');
  await attach({ name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('a\n') });
  const held = holdNext(), n = runs.length;
  answers = [{ env: 'default', step: 'image', setup: 'running', log: 'Installing ffmpeg…' }, held.answer];
  try {
    await say('run: ffmpeg -version');
    await held.arrived;
    // The second request leaves the files out (gen 'none'): the server answers it before anything runs.
    assert.deepEqual(runs.slice(n).map(b => [b.files.map(f => f.name), b.gen, b.has]), [[['list.txt'], undefined, undefined], [[], 'none', 1]]);
    await page.click('#send');
    await idle();
    assert.deepEqual(await steps(), [{ label: 'Command not run', exit: 'Not run: the reply was stopped first', note: '' }]);
  } finally { held.release(); answers = []; }
});

test('Stop while a command waits for its turn: it may have started meanwhile, and its step says it may have run in part', async () => {
  const held = holdNext();
  answers = [{ env: 'default', setup: 'running', step: 'queue', gen: 'none', log: 'Another command is still running in this sandbox. This one runs when it is done.' }, held.answer];
  try {
    await say('run: echo my-turn');
    await held.arrived;
    await page.click('#send');
    await idle();
    assert.deepEqual(await steps(), [{ label: 'Command stopped', exit: 'Stopped: the reply was stopped before it ended, so it may have run in part', note: '' }]);
  } finally { held.release(); answers = []; }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
