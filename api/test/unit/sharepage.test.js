'use strict';
// The page of a shared chat (lib/sharepage.js): text in, HTML out. The page is public, so what matters most is
// that nothing a user wrote can become markup of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { esc, inline, mdHtml, sharePage, endedPage } = require('../../lib/sharepage');

test('esc makes the five characters harmless that mean something in HTML', () => {
  assert.equal(esc(`<a href="x" title='y'>Tom & Jerry</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;');
  assert.equal(esc(42), '42'); assert.equal(esc(null), 'null');
});

test('inline: code, bold, italic and links', () => {
  assert.equal(inline('use `npm test` now'), 'use <code>npm test</code> now');
  assert.equal(inline('**bold** and *italic*'), '<b>bold</b> and <i>italic</i>');
  assert.equal(inline('2 * 3 * 4'), '2 * 3 * 4');                  // stars with spaces around them are just stars
  assert.equal(inline('see [the site](https://example.com/a?b=1)'), 'see <a href="https://example.com/a?b=1" rel="noopener noreferrer nofollow" target="_blank">the site</a>');
});

test('inline: only http and https links become links', () => {
  assert.equal(inline('[click](javascript:alert(1))'), '[click](javascript:alert(1))');
  assert.equal(inline('[file](file:///etc/passwd)'), '[file](file:///etc/passwd)');
});

test('inline: markup in the text is escaped before anything else', () => {
  assert.equal(inline('<img src=x onerror=alert(1)> **b**'), '&lt;img src=x onerror=alert(1)&gt; <b>b</b>');
  assert.equal(inline('[x](https://example.com/"onmouseover="alert(1))'), '<a href="https://example.com/&quot;onmouseover=&quot;alert(1" rel="noopener noreferrer nofollow" target="_blank">x</a>)');
});

test('mdHtml: headings start one level down, paragraphs keep their line breaks', () => {
  assert.equal(mdHtml('# Title\n\nFirst line\nsecond line\n\n#### Small'), '<h2>Title</h2>\n<p>First line<br>second line</p>\n<h5>Small</h5>');
  assert.equal(mdHtml(''), ''); assert.equal(mdHtml(null), ''); assert.equal(mdHtml('\n\n  \n'), '');
});

test('mdHtml: lists, quotes and tables', () => {
  assert.equal(mdHtml('- one\n- **two**\n* three'), '<ul><li>one</li><li><b>two</b></li><li>three</li></ul>');
  assert.equal(mdHtml('1. first\n2) second'), '<ol><li>first</li><li>second</li></ol>');
  assert.equal(mdHtml('> said\n> twice'), '<blockquote>said twice</blockquote>');
  assert.equal(mdHtml('| a | b |\n|---|:-:|\n| 1 | *2* |'), '<div class="tw"><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td><i>2</i></td></tr></table></div>');
});

test('mdHtml: a block of code is shown as it is, with its language above it', () => {
  assert.equal(mdHtml('```js\nconst a = "<b>";\n**not bold**\n```\nafter'), '<div class="code"><div class="code-h">js</div><pre>const a = &quot;&lt;b&gt;&quot;;\n**not bold**</pre></div>\n<p>after</p>');
  assert.equal(mdHtml('```\nplain\n```'), '<div class="code"><pre>plain</pre></div>');
  assert.equal(mdHtml('```py\nnever closed'), '<div class="code"><div class="code-h">py</div><pre>never closed</pre></div>');
});

test('mdHtml: no way to get markup through', () => {
  const html = mdHtml('# <script>alert(1)</script>\n\n<iframe src="//evil.example"></iframe>\n\n- <b onclick=x>item</b>\n\n> <style>*{}</style>\n\n| <td> |\n\n```<script>\n</pre><script>alert(2)</script>\n```');
  assert.equal(/<(script|iframe|style|b onclick)/i.test(html), false, html);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

const share = (chat, at = Date.UTC(2026, 0, 15, 12)) => ({ at, owner: 'abc', chat });

test('the page shows the title, the day it was shared, and the messages in order', () => {
  const html = sharePage(share({ title: 'Trip to Rome', messages: [{ role: 'user', text: 'Where to eat?\nNear the station.', files: ['map.pdf'], model: '' }, { role: 'assistant', text: 'Try **Da Enzo**.', files: [], model: 'claude-x' }] }));
  assert.ok(html.startsWith('<!doctype html><html lang="en">'));
  assert.ok(html.includes('<title>Trip to Rome · Sleutel</title>'));
  assert.ok(html.includes('<header>Trip to Rome<span>Shared with Sleutel · 15 January 2026</span></header>'));
  assert.ok(html.includes('<div class="u"><span class="file">map.pdf</span><div class="bubble">Where to eat?<br>Near the station.</div></div>'));
  assert.ok(html.includes('<div class="a"><p>Try <b>Da Enzo</b>.</p><div class="meta">claude-x</div></div>'));
  assert.ok(html.indexOf('class="u"') < html.indexOf('class="a"'));
  assert.ok(html.includes('<meta name="robots" content="noindex">'));
});

test('a chat without a title is called "Shared chat", and one without messages is an empty page', () => {
  const html = sharePage(share({ messages: [] }));
  assert.ok(html.includes('<title>Shared chat · Sleutel</title>')); assert.ok(html.includes('<main></main>'));
  assert.ok(sharePage(share({ title: 'T' })).includes('<main></main>'));
});

test('nothing in a chat can become markup or a script on the page', () => {
  const evil = '</title><script>alert(1)</script>';
  const html = sharePage(share({ title: evil, messages: [{ role: 'user', text: evil, files: [evil], model: evil }, { role: 'assistant', text: evil, files: [], model: evil }] }));
  assert.equal(html.includes('<script'), false);
  assert.equal(html.split('</title>').length, 2);                  // only the page's own closing tag
  assert.equal(html.split('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;').length, 7);      // title twice, text, file, text of the answer, model of the answer
});

test('the ended page says the link has ended, and nothing else', () => {
  assert.equal(endedPage(), '<!doctype html><meta charset="utf-8"><title>Link ended</title><p style="font-family:system-ui;padding:40px">This link has ended. The person who shared the chat can share it again.</p>');
});

test('a copy with an end says in its footer until when it works', () => {
  const html = sharePage({ ...share({ title: 'T', messages: [] }), endsAt: Date.UTC(2026, 0, 22, 12) });
  assert.ok(html.includes('<footer>A read-only copy of a chat with AI. Answers can contain mistakes. This link works until 22 January 2026.</footer>'), html.slice(-300));
});

test('a copy without one keeps the footer of today', () => {
  const html = sharePage(share({ title: 'T', messages: [] }));
  assert.ok(html.includes('<footer>A read-only copy of a chat with AI. Answers can contain mistakes.</footer>'));
});
