'use strict';
// Sandbox secrets and the send guard: the keys that commands in a sandbox may read (Settings › Passwords & keys,
// sandbox/secrets.js), which reach a command as variables only when it runs (sandbox/envs.js runEnv) and show as
// [secret NAME] in what the model and the screen get of its output (sandbox/tool.js, sandbox/terminal.js); the question
// before a message with a saved password or a key goes out (chat/send.js); and what goes along with a command of the
// files attached to a chat. With a Sleutel of its own (see lib.js); the tests that run commands need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/vault-use.test.js
// The tests build on each other in this order: the first ones find encryption off, then it is turned on. Every key,
// password and name is made up, and the AI services are the pretend ones of the test stack.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep, ROOT } = require('./lib');

const runner = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
const PASS = 'correct horse battery staple';
const TOKEN = 'ghp_zqMadeUpToken0000000001', DEPLOY = 'zq-deploy-made-up-2', OTHER = 'zq-other-made-up-3', LOGIN = 'zq-made-up-login-pass-5';
let app, ui, page, start;
const calls = [];          // what the page asked of the sandbox on the server: { what: 'run', body }

before(async () => {
  app = await stack(); ui = await open(app, { context: { locale: 'en-US' } }); page = ui.page;
  // The tab says it is in the background, so that no pull of the server's settings swaps them halfway through a test.
  const background = () => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
  const clipboard = () => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; };
  await ui.ctx.addInitScript(background); await ui.sl(background);
  await ui.ctx.addInitScript(clipboard); await ui.sl(clipboard);
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing runs on this computer
  page.on('request', r => { const m = /\/api\/sandbox\/(\w+)/.exec(r.url()); if (m) { let body = null; try { body = r.postDataJSON(); } catch {} calls.push({ what: m[1], body }); } });
  await ui.use('anthropic', 'claude-sonnet-5');
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const S = (fn, arg) => ui.sl(fn, arg);
// What a request was for, and what went out: the first words of its system text tell them apart.
// The instructions of a request: a request to Claude for a reply sends them as text blocks with a cache marker (SEND step 4).
const sysOf = r => r.format === 'anthropic' ? [].concat(r.body.system || []).map(b => typeof b === 'string' ? b : b.text || '').join('\n') : ((r.body.messages || []).find(m => m.role === 'system') || {}).content || r.body.instructions || '';
const sysText = r => { const s = sysOf(r); return Array.isArray(s) ? s.map(x => x.text || '').join('\n') : String(s); };
const kind = r => { const s = sysText(r); return /^You name conversations/.test(s) ? 'title' : /^You are the router/.test(s) ? 'router' : /^You shorten a chat/.test(s) ? 'summary' : /^List the personal names/.test(s) ? 'names'
  : /You plan work for a chat assistant/.test(s) ? 'plan' : /You are "[^"]+", one of \d+ AI agents/.test(s) ? 'agent' : r.stream ? 'chat' : 'second'; };
const sent = what => app.model.requests.filter(r => kind(r) === what);
const raw = r => JSON.stringify(r.body);
// Where in these requests something shows that should not be in them, with a little of what is around it.
const leaks = (reqs, re) => [].concat(reqs).flatMap(r => { const m = new RegExp('.{0,40}(?:' + re.source + ').{0,40}', re.flags).exec(raw(r)); return m ? [`${r.provider}, ${kind(r)}: ${m[0]}`] : []; });
const lastChat = async () => { await page.locator('#chatList .chat-item').first().click(); await page.waitForSelector('.msg-assistant'); };

// From the same place as a new account with Claude Sonnet 5, before encryption is on: nothing running, an empty new
// chat, no requests remembered. local: a model on this computer is connected too. set: settings on top of that.
async function fresh({ local = false, set = {} } = {}) {
  app.model.script(null);
  await page.keyboard.press('Escape');
  await S(() => { const b = document.querySelector('#send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); });
  await page.waitForSelector('#send[aria-label="Send message"]');
  await S(([was, more]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings();
  }, [start, set]);
  if (local) await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-sonnet-5');
  await page.click('#newChat');
  app.model.requests.length = 0;
}
// Once encryption is on, the settings stay as they are: only what is open is closed, and a new chat is started.
async function reset() {
  app.model.script(null);
  await page.keyboard.press('Escape');
  await S(() => {
    const send = document.getElementById('send'); if (send.getAttribute('aria-label') === 'Stop reply') send.click();
    for (const id of ['confirm', 'editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d && d.open) d.close(); }
  });
  await page.waitForSelector('#send[aria-label="Send message"]');
  await page.click('#newChat');
  app.model.requests.length = 0;
}

/* ---- Settings › Passwords & keys ---- */
async function openVault() {
  await S(() => window.__sl.openSettingsTab('vault'));
  await page.waitForSelector('#setSecrets > *', { state: 'attached' });
}
const index = () => page.$$eval('#sec-vault .set-index a', a => a.map(x => x.textContent));
const head = () => page.evaluate(() => document.getElementById('ss-setSecrets').textContent);
// Settings draws the page anew just after a dialog over it closes, and the focus goes back to its opener before that:
// a test that reads the page waits for the count it should have.
const headIs = text => page.waitForFunction(t => document.getElementById('ss-setSecrets').textContent === t, text, { timeout: 10000 });
// The rows of the section that say something instead of the list: [name, line under it].
const notes = () => page.$$eval('[aria-labelledby="ss-setSecrets"] .set-row', r => r.map(x => [x.querySelector('.set-row-name').textContent, x.querySelector('.set-row-desc').textContent]));
// The secrets in the list: [name, where it goes, its badge].
const secrets = () => page.$$eval('#setSecrets .pn-row[id^="secret-"]', r => r.map(x => [x.querySelector('.pn-main b').textContent, x.querySelector('.pn-main span').textContent, (x.querySelector('.badge') || {}).textContent || '']));
// The names of the secrets the list shows (a search hides the others).
const shown = () => page.$$eval('#setSecrets .pn-row[id^="secret-"]', r => r.filter(x => x.getClientRects().length).map(x => x.querySelector('.pn-main b').textContent));
const emptyLine = () => page.evaluate(() => { const n = document.querySelector('#setSecrets .list-empty'); return n && n.getClientRects().length ? n.textContent : null; });
async function toastAfter(text, act) {
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await act();
  await page.waitForFunction(t => document.getElementById('toast').textContent === t, text);
}
const focusOn = sel => page.waitForFunction(s => !!document.activeElement && document.activeElement.matches(s), sel, { timeout: 10000 });
const question = async () => { await page.waitForSelector('#confirm[open]'); return [await page.locator('#cfTitle').innerText(), await page.locator('#cfText').innerText()]; };
// The editor as it opened: its title, its save button and its fields as 'Label: kind'.
const form = () => page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
  fields: [...document.querySelectorAll('#edBody .field')].map(f => [f.querySelector('label'), f.querySelector('input, textarea, select')]).filter(([l, i]) => l && i)
    .map(([l, i]) => `${l.textContent}: ${i.tagName === 'INPUT' ? i.type : i.tagName.toLowerCase()}`) }));
const problem = id => page.locator(`#ed-${id}-err`).innerText();        // what the editor says under a field
async function fromMenu(name, line) {
  await page.getByRole('button', { name: `Options for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: line, exact: true }).click();
}
// The saved items, through core/passwords.js (the one way to them), and one item put there.
const items = kind => S(async k => (await import('/app/core/passwords.js')).listItems(k).map(({ updatedAt, id, ...x }) => x), kind);
const put = item => S(async item => { const P = await import('/app/core/passwords.js'), kept = P.putItem(item); if (!kept) throw new Error('not kept'); return kept.id; }, item);
const drop = name => S(async n => { const P = await import('/app/core/passwords.js'); P.listItems('secret').filter(x => x.name === n).forEach(x => P.dropItem(x.id)); }, name);
// All this browser keeps of Sleutel, as one text, and what the page shows and holds in its fields.
const kept = () => S(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'));
const holding = text => page.evaluate(t => ({ fields: [...document.querySelectorAll('input, textarea')].filter(f => f.value.includes(t)).map(f => f.id || f.tagName),
  markup: document.documentElement.outerHTML.includes(t) }), text);

/* ---- the sandbox ---- */
const addEnvs = list => S(l => { const sl = window.__sl; sl.seedEnvs(); sl.S.sandbox.envs = sl.S.sandbox.envs.filter(e => !l.some(n => n.id === e.id)); sl.S.sandbox.envs.push(...l); sl.saveSettings(); }, list);
const pick = id => S(i => window.__sl.pickEnv(i), id);
const runs = () => calls.filter(c => c.what === 'run');
const chatReqs = () => app.model.requests.filter(r => r.stream);
const results = () => chatReqs().pop().results;                   // what the model got back from the last round of commands
const told = r => { const t = sysText(r), i = t.indexOf('# Your sandbox computer'); return i < 0 ? '' : t.slice(i); };
const ended = async (ms = 60000) => {
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: ms, polling: 50 });
  return ui.last();
};
const say = async text => { const n = await page.locator('.msg-assistant').count(); await ui.say(text); await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 }); };
const ask = async (text, ms) => { await say(text); return ended(ms); };
// The command steps of the last reply, as the screen has them.
const steps = () => page.locator('.msg-assistant').last().evaluate(m => {
  const t = (e, s) => { const x = e.querySelector(s); return x ? x.textContent : ''; };
  return [...m.querySelectorAll('.step')].filter(s => s.querySelector('.cmd-in')).map(s => ({ command: t(s, '.cmd-in'), output: t(s, '.cmd-body pre:not(.cmd-in)'), exit: t(s, '.cmd-exit'), note: t(s, '.cmd-note') }));
});
const ok = (out, err = '') => `exit code: 0\n--- stdout ---\n${out}\n--- stderr ---\n${err}`;
// The terminal of the chat that is open, in the environment of that id ('' the default one), and what it showed.
const TERM = '#panel .term-in input';
async function terminal(id) {
  await S(i => { const sl = window.__sl; sl.openTerminal(i ? sl.sbxEnvs().find(e => e.id === i) : null, sl.current()); }, id);
  await page.locator(TERM).waitFor();
}
const termOut = () => page.locator('#pnBody .term-out').evaluate(e => e.textContent);
async function typeIn(command) {
  await page.fill(TERM, command); await page.press(TERM, 'Enter');
  await page.waitForFunction(() => { const b = document.querySelector('#pnBody .term-in button'); return b && b.textContent === 'Run'; }, null, { timeout: 60000, polling: 50 });
  return termOut();
}

const BUILD = { id: 'evu-build', name: 'Build box', image: 'base', scope: 'chat', storage: 'ram', net: 'none', hosts: [], vars: { GREETING: 'hello', GITHUB_TOKEN: 'from-the-environment' }, notes: '', approve: '', setup: '', start: '' };
const ELSE = { id: 'evu-else', name: 'Somewhere else', image: 'base', scope: 'chat', storage: 'ram', net: 'none', hosts: [], vars: {}, notes: '', approve: '', setup: '', start: '' };

/* ================= the tests ================= */

test('an attached file is known by a signature of its contents, not only by its name and its length', () => {
  // features/python.js runs in a browser only; its fileSig is one line that needs nothing else.
  const line = /^export const fileSig = (.*);$/m.exec(fs.readFileSync(path.join(ROOT, 'web/app/features/python.js'), 'utf8'));
  assert.ok(line, 'features/python.js has fileSig on a line of its own');
  const fileSig = new Function('return ' + line[1])();
  assert.equal(fileSig('notes.txt', 3, 'abc'), fileSig('notes.txt', 3, 'abc'));
  assert.notEqual(fileSig('notes.txt', 3, 'abc'), fileSig('notes.txt', 3, 'abd'), 'same name and length, other contents');
  assert.notEqual(fileSig('notes.txt', 3, 'abc'), fileSig('other.txt', 3, 'abc'));
  assert.notEqual(fileSig('blob.bin', 3, Uint8Array.from([1, 2, 3])), fileSig('blob.bin', 3, Uint8Array.from([1, 2, 4])));
  assert.equal(fileSig('blob.bin', 3, Uint8Array.from([1, 2, 3])), fileSig('blob.bin', 3, Uint8Array.from([1, 2, 3])));
});

test('with a local model connected, a name that stands only in the notes or the name of the environment of the Computer is found and masked too', async () => {
  const NAMES = ['Sofie Janssens', 'Tom Maes'], seen = [];
  const envs = [{ id: 'env-notes', name: 'Project code', image: 'base', net: 'none', notes: 'Ask Sofie Janssens when the build fails.' },
    { id: 'env-shared', name: 'Laptop of Tom Maes', scope: 'shared', image: 'base', net: 'none', notes: '' }];
  for (const env of envs) {
    await fresh({ local: true, set: { mask: { on: true }, sandbox: { on: true, env: env.id, envs: [env] } } });
    app.model.script(r => kind(r) === 'names' ? { text: JSON.stringify(NAMES.filter(n => r.said.includes(n))) } : null);
    await ui.say('say: Hello there.');
    await ui.reply(/Hello there\./);
    const sys = sysOf(sent('chat')[0]);
    seen.push({ hint: /^# Your sandbox computer$/m.test(sys), read: sent('names').flatMap(r => NAMES.filter(n => r.said.includes(n))),
      leaks: leaks(sent('chat'), /Sofie|Janssens|Tom Maes/),
      masked: (sys.match(/Ask ⟦NAME-\d+⟧ when|Laptop of ⟦NAME-\d+⟧/) || [''])[0].replace(/\d+/, 'n') });
  }
  assert.deepEqual(seen, [{ hint: true, read: ['Sofie Janssens'], leaks: [], masked: 'Ask ⟦NAME-n⟧ when' },
    { hint: true, read: ['Tom Maes'], leaks: [], masked: 'Laptop of ⟦NAME-n⟧' }]);
});

test('a reply under the privacy mask that was interrupted is kept with the real values', async () => {
  await fresh();
  await ui.page.click('#newChat');
  const mask = on => ui.sl(on => { const sl = window.__sl; sl.S.mask.on = on; sl.saveSettings(); sl.renderModes(); }, on);
  await mask(true);
  try {
    await ui.say('slow: Mail jan.peeters@example.com about it. ' + Array.from({ length: 80 }, (_, i) => 'word' + i).join(' '));
    await ui.page.waitForFunction(() => /word3\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''));
    await ui.sl(() => window.__sl.saveChats());
    await ui.reload();
  } finally { await mask(false); }
  await lastChat();
  const reply = ui.page.locator('.msg-assistant').last();
  assert.equal(await reply.locator('.msg-note').innerText(), 'This reply was interrupted before it ended. Choose Continue or Retry.');
  const text = await reply.locator('.prose').innerText();
  assert.match(text, /^Mail jan\.peeters@example\.com about it\. word0 word1 word2 word3\b/);
  assert.doesNotMatch(text, /⟦/);
});

test('an imported environment asks before a command only when that is stricter than what was chosen for all of them', async () => {
  await fresh();
  const approveOf = ([mode, json]) => S(([m, j]) => { const sl = window.__sl; sl.S.sandbox.approve = m; const e = sl.importEnv(j); return typeof e === 'string' ? e : e.approve; }, [mode, json]);
  const file = approve => JSON.stringify({ sleutel: 'environment', name: 'x', approve });
  try {
    assert.equal(await approveOf(['always', file('never')]), '', 'a file cannot switch the question off');
    assert.equal(await approveOf(['always', file('risky')]), '');
    assert.equal(await approveOf(['risky', file('always')]), 'always', 'a stricter one is kept');
    assert.equal(await approveOf(['risky', file('risky')]), '');
    assert.equal(await approveOf(['never', file('risky')]), 'risky');
    assert.equal(await approveOf(['', file('always')]), 'always');
    assert.equal(await approveOf(['risky', file('sometimes')]), '');
  } finally { await S(() => { delete window.__sl.S.sandbox.approve; window.__sl.saveSettings(); }); }
});

test('a sandbox secret needs encryption and the server', async () => {
  await fresh();
  await openVault();
  assert.deepEqual(await index(), ['Keys Sleutel uses', 'Sandbox secrets', 'Saved passwords', 'Safety', 'Move to and from other password managers'], 'On this page');
  assert.equal(await head(), 'Sandbox secrets');
  assert.deepEqual(await notes(), [['Sandbox secrets need encryption', 'They are only kept encrypted with your passphrase.']]);
  assert.equal(await page.locator('#secretEncrypt').innerText(), 'Encrypt with a passphrase');
  assert.equal(await page.locator('#secretNew').count(), 0, 'there is no way to add one');
  assert.equal(await S(async t => (await import('/app/core/passwords.js')).putItem({ kind: 'secret', name: 'GITHUB_TOKEN', pass: t, env: '*' }), TOKEN), false);
  // Without the Sleutel server there is no sandbox to give a secret to.
  await S(async () => { const { SYNC } = await import('/app/core/sync.js'); SYNC.wasOn = SYNC.on; SYNC.on = () => false; await window.__sl.refreshPart('setSecrets'); });
  try {
    assert.deepEqual(await notes(), [['Sandbox secrets need the Sleutel server.', 'Commands run in a sandbox on your server. Open Sleutel through its own web address to give them keys.']]);
  } finally { await S(async () => { const { SYNC } = await import('/app/core/sync.js'); SYNC.on = SYNC.wasOn; delete SYNC.wasOn; await window.__sl.refreshPart('setSecrets'); }); }

  // When the Encryption row of Security is not there to press, its button opens Security at that row.
  await page.evaluate(() => { document.getElementById('lockRow').dataset.lock = 'gone'; });
  await page.click('#secretEncrypt');
  await focusOn('#lockRow button');
  assert.equal(await page.evaluate(() => document.querySelector('#setTabs .set-tab.is-on').id), 'tab-security');
  assert.equal(await page.locator('#editor[open]').count(), 0);
  await page.evaluate(() => { const r = document.getElementById('lockRow'); if (r.dataset.lock === 'gone') r.dataset.lock = 'off'; });
  await openVault();
  // Its button starts encryption as Security does; then the list is there, empty, under + New secret.
  await page.click('#secretEncrypt'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Choose a passphrase');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await toastAfter('Encryption is on', () => page.click('#edSave'));
  await focusOn('#secretNew');
  assert.equal(await head(), 'Sandbox secrets (0)');
  assert.equal(await emptyLine(), 'No sandbox secrets. Add a key that commands in a sandbox need, such as GITHUB_TOKEN: it stays out of what the model sees.');
  assert.deepEqual([await page.locator('#secretNew').innerText(), await page.locator('#secretNew svg').count()], ['New secret', 1], '+ New secret, with its + drawn');

  // + New secret: a name by the rule of variables, a hidden value of at most 8000 characters, and where it goes.
  await page.click('#secretNew'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { title: 'New sandbox secret', save: 'Add secret', fields: ['Name: text', 'Value: password', 'Give it to: select'] });
  assert.equal(await page.getAttribute('#ed-pass', 'maxlength'), '8000');
  const envNames = await S(() => window.__sl.sbxEnvs().map(e => e.name));
  assert.deepEqual(await page.$$eval('#ed-env option', o => o.map(x => x.textContent)), ['All environments', 'Default', ...envNames]);
  const said = () => page.locator('#edf-hWho').innerText();
  assert.equal(await said(), 'Commands the model runs can read it. In what the model sees it is hidden as [secret NAME]. At most 50 variables per environment, secrets included.');
  await page.fill('#ed-name', '1TOKEN'); await page.fill('#ed-pass', TOKEN);
  await page.click('#edSave');
  assert.equal(await problem('name'), '“1TOKEN” cannot be the name of a variable. Use letters, digits and _, not starting with a digit.');
  await page.fill('#ed-name', 'GITHUB_TOKEN');
  assert.match(await said(), /hidden as \[secret GITHUB_TOKEN\]\./);
  await toastAfter('GITHUB_TOKEN added. Commands get it from their next run.', () => page.click('#edSave'));
  await headIs('Sandbox secrets (1)');
  await focusOn('#secretNew');
  // It reaches the default environment, which has the open internet: the row says so.
  assert.deepEqual(await secrets(), [['GITHUB_TOKEN', 'All environments', 'Open internet']]);
  // What that badge means stands under the list, for every way of reading the page.
  assert.equal(await page.locator('#setSecrets .pn-note').innerText(), 'Open internet: a command in that environment can send what it reads anywhere on the internet.');
  assert.deepEqual(await items('secret'), [{ kind: 'secret', name: 'GITHUB_TOKEN', env: '*', pass: TOKEN }]);
  assert.deepEqual(await holding(TOKEN), { fields: [], markup: false });
  assert.ok(!(await kept()).includes(TOKEN), 'kept encrypted only');

  // Edit never shows the value: left empty, it keeps the one there is.
  await fromMenu('GITHUB_TOKEN', 'Edit');
  await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Edit GITHUB_TOKEN');
  assert.equal(await page.inputValue('#ed-pass'), '');
  assert.equal(await page.getAttribute('#ed-pass', 'placeholder'), 'Leave empty to keep the value it has');
  await toastAfter('Secret saved', () => page.click('#edSave'));
  await focusOn('#setSecrets .pn-row[id^="secret-"] .row-menu');
  assert.deepEqual(await items('secret'), [{ kind: 'secret', name: 'GITHUB_TOKEN', env: '*', pass: TOKEN }]);
  // A second one of that name for an environment it already reaches would leave a command to guess.
  await page.click('#secretNew'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-name', 'GITHUB_TOKEN'); await page.fill('#ed-pass', 'zq-second-made-up'); await page.selectOption('#ed-env', 'default');
  await page.click('#edSave');
  assert.equal(await problem('name'), 'GITHUB_TOKEN is already given to all environments. Give this one another name, or change that one.');
  await page.click('#edCancel');
  assert.deepEqual(await question(), ['Discard your changes?', 'What you typed in this dialog is lost.']);
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.getElementById('editor').open);

  // Delete asks first; Cancel keeps it, Delete takes it away.
  await put({ kind: 'secret', name: 'OLD_KEY', pass: 'zq-old-made-up-6', env: 'default' });
  await page.evaluate(() => window.__sl.refreshPart('setSecrets'));
  assert.deepEqual(await secrets(), [['GITHUB_TOKEN', 'All environments', 'Open internet'], ['OLD_KEY', 'Only “Default”', 'Open internet']]);
  // The search of the page finds a secret by its name, and still does after the page is drawn anew (Saved passwords,
  // drawn after this section, applies it again).
  await page.fill('#vaultSearch', 'old');
  assert.deepEqual(await shown(), ['OLD_KEY']);
  await page.evaluate(() => window.__sl.refreshPart('setSecrets'));
  assert.deepEqual(await shown(), ['OLD_KEY']);
  await page.fill('#vaultSearch', '');
  assert.deepEqual(await shown(), ['GITHUB_TOKEN', 'OLD_KEY']);
  await fromMenu('OLD_KEY', 'Delete');
  assert.deepEqual(await question(), ['Delete OLD_KEY?', 'Commands no longer get it.']);
  assert.equal(await page.locator('#cfYes').innerText(), 'Delete');
  await page.click('#cfNo');
  assert.equal((await items('secret')).length, 2);
  await fromMenu('OLD_KEY', 'Delete');
  await question();
  await toastAfter('OLD_KEY deleted', () => page.click('#cfYes'));
  assert.deepEqual(await secrets(), [['GITHUB_TOKEN', 'All environments', 'Open internet']]);
  await focusOn('#setSecrets .pn-row[id^="secret-"] .row-menu');

  // A secret given to no environment yet (an import without one) says so, and its editor keeps it there until another
  // place is chosen.
  const loose = await put({ kind: 'secret', name: 'LOOSE_KEY', pass: 'zq-loose-made-up-8' });
  await page.evaluate(() => window.__sl.refreshPart('setSecrets'));
  assert.deepEqual(await secrets(), [['GITHUB_TOKEN', 'All environments', 'Open internet'], ['LOOSE_KEY', 'No environment yet', '']]);
  await fromMenu('LOOSE_KEY', 'Edit');
  await page.waitForSelector('#editor[open]');
  assert.deepEqual(await page.$eval('#ed-env', s => [s.value, s.selectedOptions[0].textContent, s.options[0].textContent]), ['', 'No environment yet', 'No environment yet']);
  await toastAfter('Secret saved', () => page.click('#edSave'));
  assert.deepEqual((await items('secret')).find(x => x.name === 'LOOSE_KEY'), { kind: 'secret', name: 'LOOSE_KEY', pass: 'zq-loose-made-up-8' });
  // Renamed on another device while its row is shown: Delete asks about it by the name it has now.
  await focusOn('#setSecrets .pn-row[id^="secret-"] .row-menu');
  await S(async id => { const P = await import('/app/core/passwords.js'), x = P.listItems('secret').find(i => i.id === id); P.putItem({ ...x, name: 'RENAMED_KEY' }); }, loose);
  await fromMenu('LOOSE_KEY', 'Delete');
  assert.deepEqual(await question(), ['Delete RENAMED_KEY?', 'Commands no longer get it.']);
  await toastAfter('RENAMED_KEY deleted', () => page.click('#cfYes'));
  assert.deepEqual(await secrets(), [['GITHUB_TOKEN', 'All environments', 'Open internet']]);
  await page.click('#setClose');
});

test('a saved password typed into a message asks before sending, and no saved password reaches a model request otherwise', async () => {
  await reset();
  await put({ kind: 'login', name: 'example.com', user: 'jan', pass: LOGIN });
  const secretsIn = reqs => leaks(reqs, new RegExp([LOGIN, TOKEN, 'sk-test-openai-made-up'].join('|')));
  // A message without one goes at once.
  await ui.say('say: Nothing secret here.');
  await ui.reply(/Nothing secret here\./);
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  // With a saved password it asks first, without saying which. Cancel (which has the focus) leaves it in the box.
  const text = `say: The password is ${LOGIN} for the site.`, n = app.model.requests.length;
  await page.fill('#input', text); await page.click('#send');
  assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to Anthropic, an AI service.']);
  assert.equal(await page.locator('#cfYes').innerText(), 'Send anyway');
  assert.match(await page.getAttribute('#cfYes', 'class'), /\bbtn-danger-solid\b/);
  await focusOn('#cfNo');
  await page.click('#cfNo');
  await focusOn('#input');
  assert.equal(await page.inputValue('#input'), text);
  // A sandbox secret is a saved password too; a key Sleutel uses has a question of its own. Escape is Cancel.
  await page.fill('#input', `say: the token ${TOKEN}`); await page.click('#send');
  assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to Anthropic, an AI service.']);
  await page.keyboard.press('Escape');
  await S(() => { window.__sl.S.keys.openai = 'sk-test-openai-made-up'; window.__sl.saveSettings(); });
  await page.fill('#input', 'say: my key is sk-test-openai-made-up'); await page.click('#send');
  assert.deepEqual(await question(), ['Send a key?', 'This message holds one of the keys Sleutel uses. It would go to Anthropic, an AI service.']);
  await page.keyboard.press('Escape');
  // To a model on a server of your own, the question says that.
  await ui.use('local', 'local-test-model');
  try {
    await page.fill('#input', text); await page.click('#send');
    assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to your local model, the model server you set up.']);
    await page.keyboard.press('Escape');
  } finally { await ui.use('anthropic', 'claude-sonnet-5'); await S(() => { delete window.__sl.S.localUrl; window.__sl.saveSettings(); }); }
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  await sleep(300);
  assert.equal(app.model.requests.length, n, 'nothing went out');
  assert.deepEqual(secretsIn(app.model.requests), []);
  // Send anyway sends the message as it is.
  await page.fill('#input', text); await page.click('#send');
  await question(); await page.click('#cfYes');
  await ui.reply(/The password is/);
  assert.equal(secretsIn(app.model.requests.slice(n)).length, 1);
  // A sent question that is edited asks the same before it goes again: Cancel keeps the edit box as it is.
  const m = app.model.requests.length, mine = page.locator('.msg-user').first();
  await mine.hover(); await mine.locator('[aria-label="Edit message"]').click();
  assert.equal(await page.inputValue('.edit-box textarea'), 'say: Nothing secret here.');
  await page.fill('.edit-box textarea', `say: Edited with ${LOGIN} in it.`); await page.click('.edit-box .btn-primary');
  assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to Anthropic, an AI service.']);
  await page.click('#cfNo');
  await focusOn('.edit-box textarea');
  assert.equal(await page.inputValue('.edit-box textarea'), `say: Edited with ${LOGIN} in it.`);
  await sleep(300);
  assert.equal(app.model.requests.length, m, 'nothing went out');
  await page.click('.edit-box .btn-primary'); await question(); await page.click('#cfYes');
  await ui.reply(/Edited with/);
  // With the warning switched off it does not ask.
  await reset();
  await S(() => { const S = window.__sl.S; S.vaultOpts = { ...S.vaultOpts, warnSend: false }; window.__sl.saveSettings(); });
  try {
    await ui.say(`say: Once more ${LOGIN}.`);
    await ui.reply(/Once more/);
    assert.equal(await page.locator('#confirm[open]').count(), 0);
  } finally { await S(() => { const S = window.__sl.S; delete S.vaultOpts.warnSend; delete S.keys.openai; window.__sl.saveSettings(); }); }
});

test('an edited question sent while a reply is written says to wait first, without asking about the saved password in it', async () => {
  await reset();
  await ui.say('say: A first question.');
  await ui.reply(/A first question\./);
  const mine = page.locator('.msg-user').first();
  await mine.hover(); await mine.locator('[aria-label="Edit message"]').click();
  await page.fill('.edit-box textarea', `say: Edited with ${LOGIN} in it.`);
  // The message box starts a reply while the edit box is open.
  await say('slow: ' + Array.from({ length: 80 }, (_, i) => 'word' + i).join(' '));
  try {
    await toastAfter('Wait until the reply is finished', () => page.click('.edit-box .btn-primary'));
    await sleep(300);
    assert.equal(await page.locator('#confirm[open]').count(), 0, 'no question whose answer is not kept');
    assert.equal(await page.inputValue('.edit-box textarea'), `say: Edited with ${LOGIN} in it.`);
  } finally { await S(() => { const b = document.getElementById('send'); if (b.getAttribute('aria-label') === 'Stop reply') b.click(); }); }
  await page.waitForSelector('#send[aria-label="Send message"]');
  // Once it is done, the edited question asks before it goes.
  await page.click('.edit-box .btn-primary');
  assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to Anthropic, an AI service.']);
  await page.click('#cfNo');
});

// The switch is drawn by features/vault.js, which the merge changes: see Lines for the merge in the report of vault-use.
test('the switch in Safety turns the question before sending off and on', async () => {
  await reset();
  await openVault();
  assert.deepEqual(await page.$$eval('#setPasswords .switch', s => s.map(x => [x.id, x.checked])), [['vaultAskPass', false], ['vaultClearClip', false], ['vaultWarnSend', true]]);
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('vaultWarnSend').closest('.set-row').querySelectorAll('.set-row-name, .set-row-desc')].map(n => n.textContent)),
    ['Warn before sending a password in a message', 'Sleutel asks before a message that holds one of your saved passwords or keys goes to an AI service.']);
  await page.uncheck('#vaultWarnSend');
  assert.equal(await S(() => window.__sl.S.vaultOpts.warnSend), false);
  await page.click('#setClose');
  await ui.say(`say: Without a question ${LOGIN}.`);
  await ui.reply(/Without a question/);
  assert.equal(await page.locator('#confirm[open]').count(), 0);
  await reset();
  await openVault();
  await page.check('#vaultWarnSend');
  await page.click('#setClose');
  await page.fill('#input', `say: With a question ${LOGIN}.`); await page.click('#send');
  assert.deepEqual(await question(), ['Send a saved password?', 'This message holds one of your saved passwords. It would go to Anthropic, an AI service.']);
  await page.click('#cfNo');
});

test('a secret reaches the run\'s variables but never Copy as JSON', { skip: runner }, async () => {
  await reset();
  await addEnvs([BUILD, ELSE]);
  // The default environment goes along only with a secret given to it: GITHUB_TOKEN is given to all of them.
  await pick('');
  await ask('run: echo "${#GITHUB_TOKEN}"');
  assert.deepEqual(runs().pop().body.env, { vars: { GITHUB_TOKEN: TOKEN } });
  assert.deepEqual(results(), [ok(`${TOKEN.length}\n`)]);
  await put({ kind: 'secret', name: 'DEPLOY_KEY', pass: DEPLOY, env: BUILD.id });
  await put({ kind: 'secret', name: 'OTHER_KEY', pass: OTHER, env: ELSE.id });
  await reset();
  await pick(BUILD.id);
  // A secret wins over a variable of the environment with the same name; one given to another environment stays there.
  await ask('run: echo "$GREETING" "${#GITHUB_TOKEN}" "${#DEPLOY_KEY}" "${OTHER_KEY:-none}"');
  assert.deepEqual(runs().pop().body.env.vars, { GREETING: 'hello', GITHUB_TOKEN: TOKEN, DEPLOY_KEY: DEPLOY });
  assert.deepEqual(results(), [ok(`hello ${TOKEN.length} ${DEPLOY.length} none\n`)]);
  assert.ok(told(chatReqs().pop()).includes('\n- These variables hold keys or passwords the user gave this environment: GITHUB_TOKEN, DEPLOY_KEY. Use them by name (as $GITHUB_TOKEN); what you see of their values is hidden as [secret NAME], so do not try to print them.\n'));
  // The environment as it is kept, and as Copy as JSON gives it, has its own variables only.
  assert.deepEqual(await S(i => window.__sl.sbxEnvs().find(e => e.id === i).vars, BUILD.id), BUILD.vars);
  await S(i => window.__sl.editEnv(window.__sl.sbxEnvs().find(e => e.id === i)), BUILD.id);
  await page.waitForSelector('#editor[open]');
  assert.match(await page.locator('#edBody').innerText(), /For a key, use a sandbox secret instead: Settings › Passwords & keys\./);
  await page.getByRole('button', { name: 'Copy as JSON', exact: true }).click();
  await page.waitForFunction(() => window.__copied.length > 0);
  const copied = await S(() => window.__copied.pop());
  assert.deepEqual(JSON.parse(copied).vars, BUILD.vars);
  assert.ok(![TOKEN, DEPLOY, OTHER].some(v => copied.includes(v)));
  await page.click('#edCancel');
  assert.deepEqual((await S(i => window.__sl.exportEnv(window.__sl.sbxEnvs().find(e => e.id === i)), BUILD.id)).vars, BUILD.vars);
  const settings = await S(() => JSON.stringify(window.__sl.S.sandbox)), here = await kept();
  assert.ok(![TOKEN, DEPLOY, OTHER].some(v => settings.includes(v)), 'the settings of the sandbox hold no secret');
  assert.ok(![TOKEN, DEPLOY, OTHER].some(v => here.includes(v)), 'this browser keeps them encrypted only');
});

test('the model sees [secret NAME] instead of the value', { skip: runner }, async () => {
  await reset();
  await pick(BUILD.id);
  // As it is, as base64 (with and without the newline of echo), and a secret of another environment that a file holds.
  await ask('run: echo "$GITHUB_TOKEN $DEPLOY_KEY"; printf %s "$DEPLOY_KEY" | base64; echo "$GITHUB_TOKEN" | base64; echo "zq-other-""made-up-3" >&2');
  assert.deepEqual(results(), [ok('[secret GITHUB_TOKEN] [secret DEPLOY_KEY]\n[secret DEPLOY_KEY]\n[secret GITHUB_TOKEN]\n', '[secret OTHER_KEY]\n')]);
  const [s] = await steps();
  assert.equal(s.output, '[secret GITHUB_TOKEN] [secret DEPLOY_KEY]\n[secret DEPLOY_KEY]\n[secret GITHUB_TOKEN]\n\n[secret OTHER_KEY]\n');
  assert.deepEqual(leaks(app.model.requests, new RegExp([TOKEN, DEPLOY, OTHER].join('|'))), []);
  for (const v of [TOKEN, DEPLOY, OTHER]) assert.deepEqual(await holding(v), { fields: [], markup: false });
  // The terminal shows them the same way.
  await terminal(BUILD.id);
  assert.equal(await typeIn('echo "$DEPLOY_KEY"; echo "$GITHUB_TOKEN" | base64'), '$ echo "$DEPLOY_KEY"; echo "$GITHUB_TOKEN" | base64\n[secret DEPLOY_KEY]\n[secret GITHUB_TOKEN]\n');
  assert.deepEqual(runs().pop().body.env.vars, { GREETING: 'hello', GITHUB_TOKEN: TOKEN, DEPLOY_KEY: DEPLOY });
  await page.click('#pnClose');
});

test('a secret in the name of a file a command left, or in a host the network list refused, is hidden too', { skip: runner }, async () => {
  await reset();
  // With capitals: the network proxy writes the hosts it refused in small letters (runner/egress.js).
  const HOST = 'ZqHostMadeUp0007', anyCase = new RegExp(HOST, 'i');
  const LIMITED = { ...ELSE, id: 'evu-limited', name: 'Limited', net: 'limited', hosts: ['example.org'] };
  const FAILS = { ...LIMITED, id: 'evu-fails', name: 'Setup fails', setup: 'curl -s -m 8 -o /dev/null "https://$HOST_KEY.example.com/" || exit 3' };
  await addEnvs([LIMITED, FAILS]);
  await put({ kind: 'secret', name: 'HOST_KEY', pass: HOST, env: '*' });
  // Nowhere on the page and in nothing the chat keeps, also not in small letters.
  const nowhere = async what => {
    assert.deepEqual(leaks(app.model.requests, anyCase), [], what + ': the model got it');
    assert.ok(!anyCase.test(await page.evaluate(() => document.documentElement.outerHTML)), what + ': the page shows it');
    assert.ok(!anyCase.test(await S(() => JSON.stringify(window.__sl.chats))), what + ': the chats hold it');
  };
  try {
    // A file in /workspace/out with the secret in its name: the model and the button under the reply get its name with
    // [secret HOST_KEY], and that button still downloads the file, under the name it shows.
    await pick('');
    await ask('run: mkdir -p /workspace/out; echo hi > "/workspace/out/$HOST_KEY.txt"');
    assert.deepEqual(results(), [ok('') + '\n--- files in /workspace/out ---\n[secret HOST_KEY].txt (3 bytes)']);
    const file = page.locator('.msg-assistant').last().locator('.sbx-files button');
    assert.equal(await file.innerText(), '[secret HOST_KEY].txt (1 KB)');
    await nowhere('a file');
    const [download] = await Promise.all([page.waitForEvent('download'), file.click()]);
    assert.equal(download.suggestedFilename(), '[secret HOST_KEY].txt');
    assert.equal(fs.readFileSync(await download.path(), 'utf8'), 'hi\n');
    // Its real name stays in the memory of this page only: a copy of the chat (after a sync, or once the page is loaded
    // again) says why it cannot be downloaded.
    await S(() => { const sl = window.__sl, c = sl.current(); c.messages = JSON.parse(JSON.stringify(c.messages)); sl.renderAll(); });
    await toastAfter('The name of this file holds a sandbox secret, which Sleutel does not keep. Ask Sleutel to give the file another name, then download it.',
      () => page.locator('.msg-assistant').last().locator('.sbx-files button').click());

    // A host with the secret in its name that the network list refused: in what the model is told and in the step.
    await reset();
    await pick(LIMITED.id);
    await ask('run: curl -s -m 8 -o /dev/null "https://$HOST_KEY.example.com/"; echo done');
    assert.deepEqual(results(), ['Note: the network list of this environment refused: [secret HOST_KEY].example.com. If one of these is needed, tell the user which, so they can add it to the environment in Settings › Computer.\n'
      + ok('done\n')]);
    assert.equal((await steps())[0].note, 'Refused by the network list: [secret HOST_KEY].example.com');
    await nowhere('a host');
    // The same in the terminal, for both (another host: the proxy notes a host it just refused only once).
    await terminal(LIMITED.id);
    assert.equal(await typeIn('curl -s -m 8 -o /dev/null "https://term-$HOST_KEY.example.com/"; mkdir -p /workspace/out; echo hi > "/workspace/out/$HOST_KEY.txt"'),
      '$ curl -s -m 8 -o /dev/null "https://term-$HOST_KEY.example.com/"; mkdir -p /workspace/out; echo hi > "/workspace/out/$HOST_KEY.txt"\n'
      + '[refused by the network list: term-[secret HOST_KEY].example.com]\n');
    assert.equal(await page.locator('#pnBody .sbx-files button').innerText(), '[secret HOST_KEY].txt (1 KB)');
    await nowhere('the terminal');
    await page.click('#pnClose');

    // A setup script that a refused host made fail.
    await reset();
    await pick(FAILS.id);
    await ask('run: echo after-the-setup', 90000);
    assert.match(results()[0], /^The command was not run, because the setup script of this sandbox environment failed with exit code 3\.\n[\s\S]*\n--- hosts that the network list of this environment refused ---\n\[secret HOST_KEY\]\.example\.com\n/);
    assert.equal((await steps())[0].note, 'Refused by the network list: [secret HOST_KEY].example.com');
    await nowhere('a setup script');
  } finally { await drop('HOST_KEY'); }
});

test('too many variables are refused with the count', { skip: runner }, async () => {
  await reset();
  const vars = Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`V${String(i + 1).padStart(2, '0')}`, 'x']));
  const BIG = { ...BUILD, id: 'evu-big', name: 'Big build', vars };
  await addEnvs([BIG]);
  await pick(BIG.id);
  // 49 of its own and GITHUB_TOKEN: 50, which a command can have.
  await ask('run: echo "$V49" "${#GITHUB_TOKEN}"');
  assert.equal(Object.keys(runs().pop().body.env.vars).length, 50);
  assert.deepEqual(results(), [ok(`x ${TOKEN.length}\n`)]);
  // One secret more, and nothing runs: the step says why, the model hears the count.
  await put({ kind: 'secret', name: 'EXTRA_KEY', pass: 'zq-extra-made-up-4', env: BIG.id });
  try {
    const n = runs().length;
    await ask('run: echo one-too-many');
    assert.equal(runs().length, n);
    assert.deepEqual(results(), ['The command was not run: the environment “Big build” has 51 variables with the sandbox secrets given to it, and a command can get at most 50. Tell the user: they can take variables out of the environment in Settings › Computer, or give it fewer sandbox secrets in Settings › Passwords & keys.']);
    assert.equal((await steps())[0].exit, 'Too many variables for “Big build”: at most 50, secrets included.');
    await terminal(BIG.id);
    assert.equal(await typeIn('echo from-the-terminal'), '$ echo from-the-terminal\n[Too many variables for “Big build”: at most 50, secrets included; the command was not run]\n');
    assert.equal(runs().length, n);
    await page.click('#pnClose');
  } finally { await drop('EXTRA_KEY'); }
  // Variables that are too long together, with a secret: the server takes at most 64 KB of an environment.
  await addEnvs([{ ...BIG, vars: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`L${i}`, 'y'.repeat(7900)])) }]);
  await put({ kind: 'secret', name: 'LONG_KEY', pass: 'z'.repeat(3000), env: BIG.id });
  try {
    const n = runs().length;
    await ask('run: echo too-long');
    assert.equal(runs().length, n);
    assert.equal((await steps())[0].exit, 'The variables of “Big build” are too long together: at most 64 KB, secrets included.');
  } finally { await drop('LONG_KEY'); }
});

test('Enter in the terminal while a command runs does not stop it', { skip: runner }, async () => {
  await reset();
  await pick('');
  await terminal('');
  await page.fill(TERM, 'echo first; sleep 5; echo done'); await page.press(TERM, 'Enter');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-state').textContent === 'Running…', null, { timeout: 10000, polling: 50 });
  await page.fill(TERM, 'echo second'); await page.press(TERM, 'Enter');
  assert.equal(await page.locator('#pnBody .term-state').innerText(), 'Wait for the command to end, or press Stop.');
  await page.waitForFunction(() => document.querySelector('#pnBody .term-in button').textContent === 'Run', null, { timeout: 60000, polling: 50 });
  assert.equal(await termOut(), '$ echo first; sleep 5; echo done\nfirst\ndone\n');
  assert.equal(await page.inputValue(TERM), 'echo second', 'what was typed waits');
  await page.click('#pnClose');
});

test('an imported environment says when it asks before a command, also when the file asked for less', { skip: runner }, async () => {
  await reset();
  await S(() => { window.__sl.S.sandbox.approve = 'risky'; window.__sl.saveSettings(); });
  try {
    await S(() => window.__sl.envImport());
    await page.waitForSelector('#editor[open]');
    await page.fill('#ed-json', JSON.stringify({ sleutel: 'environment', name: 'Lax', approve: 'never', setup: 'echo ready' }));
    await page.click('#edSave');
    await page.waitForFunction(() => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Imported environment');
    assert.equal(await page.textContent('#edf-hFrom'), 'Sleutel filled this in. Read the setup script before you create it: it runs on your server. '
      + 'It asks before a command runs as you chose for all environments (risky only), not “never” as the file says. Show setup script');
    assert.equal(await page.inputValue('#ed-approve'), '', 'As for all environments');
  } finally {
    await S(() => { const d = document.getElementById('editor'); if (d.open) d.close(); delete window.__sl.S.sandbox.approve; window.__sl.saveSettings(); });
  }
});

test('thirty-five attached files all reach the sandbox, at most thirty in a request, and the next command sends none', { skip: runner }, async () => {
  await reset();
  await pick('');
  const files = Array.from({ length: 35 }, (_, i) => ({ name: `f${String(i + 1).padStart(2, '0')}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`file ${i + 1}\n`) }));
  await page.setInputFiles('#file', files);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 35);
  const n = runs().length;
  await ask('run: ls /workspace/data | wc -l', 90000);
  assert.deepEqual(runs().slice(n).map(c => [c.body.command, c.body.files.length]), [[': putting the attached files in /workspace/data', 30], ['ls /workspace/data | wc -l', 5]]);
  assert.deepEqual(results(), [ok('35\n')]);
  await ask('run: cat /workspace/data/f35.txt');
  assert.deepEqual(runs().pop().body.files, []);
  assert.deepEqual(results(), [ok('file 35\n')]);
});

test('a file over 20 MB stays out of the sandbox and the model is told, the files after it still come along', { skip: runner }, async () => {
  await reset();
  await pick('');
  const big = Buffer.alloc(20900000, 'z');          // text, which the page keeps up to 20 MiB, and over the 20 MB a command takes
  await page.setInputFiles('#file', [{ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('first\n') }, { name: 'big.log', mimeType: 'text/plain', buffer: big },
    { name: 'c.txt', mimeType: 'text/plain', buffer: Buffer.from('third\n') }]);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 3, null, { timeout: 30000 });
  await ask('run: cat /workspace/data/a.txt /workspace/data/c.txt; ls /workspace/data', 120000);
  assert.deepEqual(runs().pop().body.files.map(f => f.name), ['a.txt', 'c.txt']);
  assert.deepEqual(results(), ['Note: big.log is larger than 20 MB, more than the sandbox takes, so it did not come along to /workspace/data. Ask the user for a smaller file, or for it in parts.\n'
    + ok('first\nthird\na.txt\nc.txt\n')]);
  assert.equal((await steps()).pop().note, 'Too large for the sandbox (over 20 MB): big.log');
  // The chat with the large file goes, so that it is not saved again and again.
  await S(() => { const sl = window.__sl, c = sl.current(); c.messages.length = 0; sl.saveChats(); });
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
