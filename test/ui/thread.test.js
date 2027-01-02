'use strict';
// The conversation on screen: the buttons under a question and under a reply, the blocks of a reply (finished and
// while it is written) and what stands under a reply, each in its order. main.js hands most of these to the general
// parts as lists (ui/message.js, ui/markdown.js), so an entry in the wrong place or of the wrong kind shows up here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The elements in a box, one line each: tag and classes, then tooltip, name for screen readers, what it opens and
// its text, where it has them.
const contents = loc => loc.evaluate(box => [...box.children].map(e => [e.tagName.toLowerCase() + [...e.classList].map(c => '.' + c).join(''),
  e.title && `title=${e.title}`, e.getAttribute('aria-label') && `label=${e.getAttribute('aria-label')}`,
  e.getAttribute('aria-haspopup') && `popup=${e.getAttribute('aria-haspopup')}`, e.innerText.trim() && `text=${e.innerText.trim()}`].filter(Boolean).join(' | ')));
// The blocks of a reply: what each is shown as, and the buttons above it (with their tooltips). A block shown as a
// picture keeps its code, folded away, with buttons of its own.
const blocks = loc => loc.evaluate(prose => [...prose.querySelectorAll(':scope > div')].map(b => {
  const tools = box => [...box.querySelectorAll(':scope > .code-head > .code-tools > *')].map(x => x.innerText.trim() + (x.title ? ` (${x.title})` : '')).join(', ');
  const code = b.querySelector(':scope > .code');
  return [[...b.classList].join('.'), tools(b), code ? `folded ${code.hidden}: ${tools(code)}` : ''].filter(Boolean).join(' | ');
}));
const lastReply = () => ui.page.locator('.msg-assistant').last();
const lastQuestion = () => ui.page.locator('.msg-user').last();

test('the settings that the parts of the page add when they load keep their old order', async () => {
  // The order in which the modules run decides the order of these keys in the stored settings and in what the sync sends.
  const keys = await ui.sl(() => Object.keys(window.__sl.S));
  assert.deepEqual(keys.filter(k => ['voice', 'spend', 'sandbox', 'prompts', 'mask', 'council'].includes(k)), ['voice', 'spend', 'sandbox', 'prompts', 'mask', 'council']);
});

test('the buttons under a question and under a reply, left to right', async () => {
  await ui.say('think: Hello there.');
  await ui.reply(/Hello there/);
  assert.equal(await lastReply().locator('.steps-head .step-label').innerText(), 'Thought it through');
  // Since UX-FEATURES a message that can be deleted has Delete message or Delete reply (ui/message-delete.js) after the
  // other buttons, before the note of what the reply took.
  assert.deepEqual(await contents(lastQuestion().locator('.msg-actions')), [
    'button.act | title=Copy message | label=Copy message',
    'button.act | title=Edit and send again | label=Edit message',
    'button.act | title=Save as a / prompt | label=Save as prompt',
    'button.act.msg-del | title=Delete this message and its reply | label=Delete message',
  ]);
  const row = await contents(lastReply().locator('.msg-actions'));
  assert.deepEqual(row.slice(0, -1), [
    'button.act | title=Copy reply | label=Copy reply',
    // Changed on purpose by IMPROVE5 (note 18): Edit reply, after Copy reply, under the last reply only.
    'button.act | title=Edit this reply: the next message sends your version | label=Edit reply',
    'button.act | title=Read aloud | label=Read aloud',
    'button.act | title=Open in canvas | label=Open in canvas',
    'button.act | popup=menu | text=Download reply',
    // Changed on purpose by IMPROVE5 (note 7): Share this reply, after Download reply.
    'button.act.act-share | title=Share this reply: a link to your question and this reply only | label=Share this reply',
    'button.act | title=Branch: continue from this reply in a new chat | label=Branch from here',
    'button.act | text=Retry',
    'button.act.msg-del | title=Delete this reply | label=Delete reply',
  ]);
  assert.match(row.at(-1), /^span\.usage \| text=Claude [^,]+, (\w+ effort, )?10 tokens in, 5 out · under \$0\.001$/);

  // A later question can be branched from; only the last reply can be tried again.
  await ui.say('say: Second answer.');
  await ui.reply(/Second answer/);
  assert.deepEqual(await contents(lastQuestion().locator('.msg-actions')), [
    'button.act | title=Copy message | label=Copy message',
    'button.act | title=Edit and send again | label=Edit message',
    'button.act | title=Save as a / prompt | label=Save as prompt',
    'button.act | title=Branch: new chat with everything before this message, ready to edit | label=Branch from here',
    'button.act.msg-del | title=Delete this message and its reply | label=Delete message',
  ]);
  const first = await contents(ui.page.locator('.msg-assistant').first().locator('.msg-actions'));
  assert.deepEqual(first.map(x => x.startsWith('span') ? x.split(' | ')[0] : x.split(' | ')[1]),
    ['title=Copy reply', 'title=Read aloud', 'title=Open in canvas', 'popup=menu', 'title=Share this reply: a link to your question and this reply only', 'title=Branch: continue from this reply in a new chat', 'title=Delete this reply', 'span.usage']);      // Share this reply: on purpose by IMPROVE5 (note 7)
});

test('the blocks of a finished reply: their buttons, and the blocks that are shown as something else', async () => {
  await ui.say('say: Here are the files.\n\n```python\nprint("hi")\n```\n\n```html\n<div>Hello</div>\n```\n\n```docx\n# A letter\n\nDear reader.\n```\n\n'
    + '```image\nsize: wide\nA red bicycle by a canal\n```\n\n```js src/app.js\nconsole.log(1)\n```\n\nThat is all.');
  await ui.reply(/That is all/);
  // Changed on purpose by IMPROVE5 (note 24): every block of code has Wrap lines after Download (a document has none).
  assert.deepEqual(await blocks(lastReply().locator('.prose')), [
    'code | Run (Run this Python code in your browser), Copy (Copy the code), Download (Download file-1.py), Wrap lines (Wrap long lines in the code blocks on this device), Canvas (Open in the canvas to edit with Sleutel)',
    'vis | Run scripts (Let this page run its code. It cannot see your chats or keys, but it may still reach the internet.), Code (Show or hide the code), Full screen, HTML, PNG (Download as a picture. The page runs its code first.) | folded true: Copy (Copy the code), Download (Download file-2.html), Wrap lines (Wrap long lines in the code blocks on this device), Canvas (Open in the canvas to edit with Sleutel)',
    'code.doc-card | Copy (Copy the text), Download Word file, Canvas (Open in the canvas to edit with Sleutel)',
    'vis.vis-image | Description',
    'code | Copy (Copy the code), Download (Download app.js), Wrap lines (Wrap long lines in the code blocks on this device), Canvas (Open in the canvas to edit with Sleutel)',
  ]);
  assert.match(await lastReply().locator('.vis-image').innerText(), /Creating pictures needs an OpenAI key/);
  // The picture is not a file of the reply; the other four are. (Changed on purpose by IMPROVE5, note 18: Edit reply
  // after Copy reply moves these two one place on.)
  assert.deepEqual((await contents(lastReply().locator('.msg-actions'))).slice(4, 6), [
    'button.act | title=Download all files in this reply as one zip | text=Download 4 files',
    'button.act | popup=menu | text=Download reply',
  ]);
});

test('a block while its reply is still being written can only be copied; once stopped, the reply is whole', async () => {
  await ui.say('slow: ```python\nprint("hi")\n```\n\n```html\n<div>Hello</div>\n```\n\n```image\nA lighthouse at dusk\n```\n\n'
    + Array.from({ length: 60 }, (_, i) => 'word' + i).join(' '));
  await ui.page.waitForFunction(() => /word2\b/.test(([...document.querySelectorAll('.msg-assistant')].pop() || {}).innerText || ''), null, { timeout: 20000 });
  assert.equal(await ui.page.getAttribute('#send', 'aria-label'), 'Stop reply');
  // Changed on purpose by IMPROVE5 (note 24): Wrap lines is in the head of every block of code, also while it is written;
  // it changes how the page shows the code, nothing of the code, which can still only be copied.
  assert.deepEqual(await blocks(lastReply().locator('.prose')), ['code | Copy (Copy the code), Wrap lines (Wrap long lines in the code blocks on this device)',
    'code | Copy (Copy the code), Wrap lines (Wrap long lines in the code blocks on this device)', 'vis.vis-image | Description']);
  assert.match(await lastReply().locator('.vis-image').innerText(), /Writing the description…/, 'a picture is not made while its reply is written');
  assert.equal(await lastReply().locator('.msg-actions').count(), 0);
  await ui.page.click('#send');
  await ui.reply(/You stopped this reply/);
  assert.deepEqual((await blocks(lastReply().locator('.prose'))).map(b => b.split(' | ').slice(0, 2).join(' | ')), [
    'code | Run (Run this Python code in your browser), Copy (Copy the code), Download (Download file-1.py), Wrap lines (Wrap long lines in the code blocks on this device), Canvas (Open in the canvas to edit with Sleutel)',
    'vis | Run scripts (Let this page run its code. It cannot see your chats or keys, but it may still reach the internet.), Code (Show or hide the code), Full screen, HTML, PNG (Download as a picture. The page runs its code first.)',
    'vis.vis-image | Description',
  ]);
  assert.match(await lastReply().locator('.vis-image').innerText(), /Creating pictures needs an OpenAI key/,
    'in the chat, the picture is made (or says why not)');
  // Changed on purpose with SEND (step 2): a reply stopped after some of its words offers Continue under its note.
  assert.deepEqual((await contents(lastReply())).slice(1).map(x => x.split(' | ')[0]), ['div.prose', 'div.msg-note', 'div.msg-cont', 'div.msg-actions']);
});

test('the clock above the steps of a reply in the making moves on by itself', async () => {
  // A reply that waits, for an OK to run a command for example, is not drawn again; the page moves its clock on.
  const text = await ui.page.evaluate(async () => {
    const head = document.createElement('summary'), l = document.createElement('span'); head.className = 'steps-head'; l.className = 'step-label is-timed';
    l.dataset.t0 = Date.now() - 65000; l.dataset.base = 'Waiting for your OK…'; l.textContent = 'not moved on';
    head.appendChild(l); document.body.appendChild(head);
    await new Promise(ok => setTimeout(ok, 1300));
    head.remove(); return l.textContent;
  });
  assert.match(text, /^Waiting for your OK… 1:0[56]$/);
});

test('what stands under a reply, top to bottom, and the switch between versions', async () => {
  const now = Date.now(), q = (text, more) => ({ role: 'user', content: [{ type: 'text', text }], ...more }), a = (text, more) => ({ role: 'assistant', content: [{ type: 'text', text }], ...more });
  const reply = a('Answer one', { provider: 'anthropic', model: 'claude-haiku-5-5', usage: { in: 12, out: 34 }, error: 'The connection dropped.', stopped: true, stopReason: 'max_tokens',
    sources: [{ url: 'https://example.com/a', title: 'A source' }, { url: 'https://example.org/b', title: 'https://example.org/b' }],
    sandboxFiles: [{ path: 'out/report.txt', size: 2048 }], compare: [{ prov: 'anthropic', model: 'claude-sonnet-5', text: 'Another answer.' }] });
  const chat = { id: 'thread-parts', title: 'Parts of a reply', pinned: false, createdAt: now, updatedAt: now, messages: [
    q('Second wording', { versions: [[q('First wording'), a('First answer')], [q('Second wording'), reply]], vi: 1 }),
    { ...reply, versions: [[a('An earlier answer')], [reply]], vi: 1 },
    q('A long question'),
    a('A long answer', { provider: 'openai', model: 'gpt-6-sol', stopReason: 'max_tokens' }),
    q('The next step of the plan', { planStep: true }),
    a('Answer two', { provider: 'local', model: 'local-test-model', routed: 'local', stopReason: 'refusal' }),
  ] };
  await ui.sl(async c => { const { app } = await import('/app/core/app.js'); app.chats.push(c); window.__sl.saveChats(); window.__sl.openChat(c.id); }, chat);
  await ui.page.waitForFunction(() => document.querySelectorAll('#thread .msg').length === 6, null, { timeout: 15000 });
  const [q1, r1, , r3, q2, r2] = await ui.page.locator('#thread .msg').all();

  // The answers of other models (Compare models) come after the row of buttons of the reply: they have buttons of their own.
  assert.deepEqual((await contents(r1)).map(x => x.split(' | ')[0]), ['div', 'div.prose', 'div.sources', 'div.msg-error', 'div.msg-note', 'div.msg-note', 'div.sbx-files', 'div.msg-actions', 'div.cmp']);
  assert.deepEqual(await r1.locator(':scope > .msg-note').allInnerTexts(), ['You stopped this reply.',
    'This reply reached the length limit and was cut off. Raise “Longest Claude reply” in Settings to allow more.']);
  assert.deepEqual(await r1.locator('.sources a').allInnerTexts(), ['A source', 'example.org']);
  assert.match(await r1.locator('.sbx-files').innerText(), /From the sandbox:\s*out\/report\.txt \(2 KB\)/);
  // Only Claude's longest reply is a setting of Sleutel; a cloud reply without a count of tokens has no note of its use.
  assert.deepEqual((await contents(r3)).map(x => x.split(' | ')[0]), ['div', 'div.prose', 'div.msg-note', 'div.msg-actions']);
  assert.equal(await r3.locator(':scope > .msg-note').innerText(), 'This reply reached the model’s length limit and was cut off.');
  assert.deepEqual((await contents(r3.locator('.msg-actions'))).filter(x => x.startsWith('span')), []);
  assert.deepEqual((await contents(r2)).map(x => x.split(' | ')[0]), ['div', 'div.prose', 'div.msg-note', 'div.msg-actions']);
  assert.equal(await r2.locator(':scope > .msg-note').innerText(), 'The model declined to continue this reply.');

  // The switch comes last under a question and first under a reply.
  assert.deepEqual((await contents(q1.locator('.msg-actions'))).map(x => x.split(' | ')[0] + (x.startsWith('span') ? ' ' + x.split('text=')[1] : '')),
    ['button.act', 'button.act', 'button.act', 'span.ver 2/2']);
  const row1 = await contents(r1.locator('.msg-actions'));
  assert.equal(row1[0], 'span.ver | text=2/2');
  assert.match(row1.at(-1), /^span\.usage \| text=Claude Haiku 5\.5, 12 tokens in, 34 out · under \$0\.001$/);
  assert.deepEqual(await r1.locator('.ver button').evaluateAll(bs => bs.map(b => `${b.getAttribute('aria-label')} ${b.disabled ? 'off' : 'on'}`)), ['Previous version on', 'Next version off']);
  // A step of a work plan cannot be edited; the last reply, which the router sent to the local model, can go to the cloud model.
  assert.equal(await q2.getAttribute('class'), 'msg msg-user is-step');
  assert.deepEqual((await contents(q2.locator('.msg-actions'))).map(x => x.split(' | ')[1]), ['title=Copy message', 'title=Save as a / prompt', 'title=Branch: new chat with everything before this message, ready to edit',
    'title=Delete this message and its reply']);
  const row2 = await contents(r2.locator('.msg-actions'));
  // Changed on purpose by IMPROVE5 (note 7): Share this reply stands before Branch from here, so these are one place later.
  assert.deepEqual(row2.slice(6, 8), ['button.act | text=Retry', 'button.act | title=Not good enough? Send this question to the cloud model | text=Ask Claude Haiku 5.5 instead']);
  assert.match(row2.at(-1), /^span\.usage \| text=.*on your computer, free$/);
  assert.deepEqual(ui.errors.filter(e => e.startsWith('PAGE ERROR')), [], 'nothing that was drawn in this file threw');
});
