'use strict';
// Copy reply pastes formatted (IMPROVE5 note 23, the idea ideas-2 of the review of 1b71d6a, whose probe PROBE-A found
// only text/plain on the clipboard: a paste into a mail or a document showed ## and ** and | signs). Copy reply under a
// reply, and Ctrl+Shift+; for the last reply, put two forms of the reply on the clipboard: text/plain, the Markdown
// exactly as it was written, and text/html, the reply as it is drawn (files/save.js copyRich, ui/markdown.js proseHtml):
// without the head and the buttons of a code block, the box of a Python run, the frame of a preview and the bar above a
// table; a formula as its TeX, and a picture as its words, so that nothing of another site is fetched by the program
// that pastes. A browser without ClipboardItem copies the plain text, as before.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/copy-rich.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

const PERMS = { permissions: ['clipboard-read', 'clipboard-write'] };
const FENCE = '```';
const REPLY = '## Plan\n\n- **Buy** milk\n- Call the office\n\n| Day | Task |\n|---|---|\n| Mon | Shop |\n\n'
  + `${FENCE}python\nprint("hello")\n${FENCE}\n\nA picture: ![a cat on a mat](https://pictures.example/cat.png)`;

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app, { context: PERMS }); page = ui.page; await ui.use('anthropic', 'claude-sonnet-5'); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Every form the clipboard holds, as text, by its type.
const clipboard = (p = page) => p.evaluate(async () => {
  const o = {};
  for (const item of await navigator.clipboard.read()) for (const t of item.types) o[t] = await (await item.getType(t)).text();
  return o;
});
const blank = (p = page) => p.evaluate(() => navigator.clipboard.writeText('-'));
const lastReply = (p = page) => p.locator('#thread .msg-assistant').last();
const toastText = (p = page) => p.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });

// What a paste into a mail or a document would show, and what it must not hold.
function formatted(html, what) {
  assert.match(html, /<h2[^>]*>Plan<\/h2>/, what + ': the heading');
  assert.match(html, /<strong>Buy<\/strong>/, what + ': the bold word');
  assert.match(html, /<li>[\s\S]*Call the office/, what + ': the list');
  assert.match(html, /<table[\s\S]*<td>Mon<\/td>[\s\S]*<\/table>/, what + ': the table');
  assert.match(html.replace(/<[^>]+>/g, ''), /print\("hello"\)/, what + ': the code itself: ' + html);
  assert.doesNotMatch(html, /<button/i, what + ': no button of the page');
  assert.doesNotMatch(html, /code-head|code-tools|Run this Python|Copy the code|Canvas/, what + ': no head of the code block');
  assert.doesNotMatch(html, /run-out|run-row|Ran in your browser/, what + ': no box of a Python run');
  assert.doesNotMatch(html, /table-bar|Download as Excel/, what + ': no bar above the table');
  assert.doesNotMatch(html, /<img|<svg|pictures\.example|Load picture/i, what + ': no picture or address of another site');
  assert.match(html, /a cat on a mat/, what + ': the words of the picture');
}

test('Copy reply puts the Markdown as text and the reply as it is drawn as HTML on the clipboard, without the buttons of the page', async () => {
  await page.evaluate(() => window.__sl.newChat());
  await ui.say('say: ' + REPLY);
  await ui.reply(/Plan/);
  await page.waitForSelector('#thread .msg-assistant .code-head button');
  await blank();
  await lastReply().hover();
  const copy = lastReply().locator('.msg-actions').getByRole('button', { name: 'Copy reply' });
  await copy.click();
  await page.waitForFunction(() => !!document.querySelector('#thread .msg-assistant:last-child .msg-actions button[aria-label="Copied"]'), null, { timeout: 5000 });
  const got = await clipboard();
  assert.deepEqual(Object.keys(got).filter(t => /^text\/(plain|html)$/.test(t)).sort(), ['text/html', 'text/plain'], 'both forms: ' + Object.keys(got));
  assert.equal(got['text/plain'], REPLY, 'the plain text is the Markdown exactly');
  formatted(got['text/html'], 'Copy reply');
  // The reply on the page is as it was: its buttons, its code head and its picture button are all still there.
  assert.equal(await lastReply().locator('.code-head button').count() > 0, true);
  assert.equal(await lastReply().locator('button.pic-load').count(), 1);

  // The same with Ctrl+Shift+; (the last reply copied), from the message box.
  await blank();
  await page.focus('#input');
  await page.keyboard.press('Control+Shift+Semicolon');
  await page.waitForFunction(() => /Last reply copied/.test(document.getElementById('toast').textContent), null, { timeout: 5000 });
  const key = await clipboard();
  assert.deepEqual(Object.keys(key).filter(t => /^text\/(plain|html)$/.test(t)).sort(), ['text/html', 'text/plain']);
  assert.equal(key['text/plain'], REPLY);
  formatted(key['text/html'], 'Ctrl+Shift+;');
  assert.equal(await toastText(), 'Last reply copied', 'the words of today');
});

test('a reply with formulas copies each formula as its TeX, in the text and in the HTML', async () => {
  const text = 'The area is $a^2$ and\n\n$$\\frac{x}{2}$$';
  await page.evaluate(() => window.__sl.newChat());
  await ui.say('say: ' + text);
  await ui.reply(/The area/);
  await page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math .katex').length === 2; }, null, { timeout: 30000 });
  await blank();
  await lastReply().locator('.msg-actions').getByRole('button', { name: 'Copy reply' }).click();
  await sleep(300);
  const got = await clipboard();
  assert.equal(got['text/plain'], text);
  assert.match(got['text/html'] || '', /The area is \$a\^2\$ and/, 'the formula as written: ' + got['text/html']);
  assert.match(got['text/html'], /\$\$\\frac\{x\}\{2\}\$\$/);
  assert.doesNotMatch(got['text/html'], /katex|<math|<svg/i, 'nothing of what KaTeX drew');
});

test('a browser without ClipboardItem copies the plain text, and Copy reply says Copied as before', async () => {
  const bare = await open(app, { context: PERMS });
  try {
    await bare.ctx.addInitScript(() => { delete window.ClipboardItem; });
    await bare.reload();
    assert.equal(await bare.page.evaluate(() => typeof window.ClipboardItem), 'undefined');
    await bare.use('anthropic', 'claude-sonnet-5');
    await bare.page.evaluate(() => window.__sl.newChat());
    await bare.say('say: Plain **words** here.');
    await bare.reply(/Plain words here/);
    await blank(bare.page);
    const copy = lastReply(bare.page).locator('.msg-actions').getByRole('button', { name: 'Copy reply' });
    const handle = await copy.elementHandle();
    await copy.click();
    await bare.page.waitForFunction(b => b.getAttribute('aria-label') === 'Copied', handle, { timeout: 5000 });
    assert.deepEqual(await clipboard(bare.page), { 'text/plain': 'Plain **words** here.' });
    // Ctrl+Shift+; the same.
    await blank(bare.page);
    await bare.page.focus('#input');
    await bare.page.keyboard.press('Control+Shift+Semicolon');
    await bare.page.waitForFunction(() => /Last reply copied/.test(document.getElementById('toast').textContent), null, { timeout: 5000 });
    assert.deepEqual(await clipboard(bare.page), { 'text/plain': 'Plain **words** here.' });
  } finally { await bare.close(); }
});

// A clipboard that refuses the rich copy (a browser or a policy that allows only text): the plain copy of today.
test('a rich copy the browser refuses falls back to the plain text, with Copied', async () => {
  await page.evaluate(() => window.__sl.newChat());
  await ui.say('say: Refused **here**.');
  await ui.reply(/Refused here/);
  await blank();
  await page.evaluate(() => { window.__write = navigator.clipboard.write; navigator.clipboard.write = () => Promise.reject(new DOMException('No', 'NotAllowedError')); });
  try {
    const copy = lastReply().locator('.msg-actions').getByRole('button', { name: 'Copy reply' });
    const handle = await copy.elementHandle();
    await copy.click();
    await page.waitForFunction(b => b.getAttribute('aria-label') === 'Copied', handle, { timeout: 5000 });
    assert.deepEqual(await clipboard(), { 'text/plain': 'Refused **here**.' });
  } finally { await page.evaluate(() => { navigator.clipboard.write = window.__write; }); }
  assert.deepEqual(ui.errors.filter(e => /PAGE ERROR/.test(e)), [], 'no errors in the page');
});
