'use strict';
// The page of a shared chat (lib/sharepage.js): text in, HTML out. The page is public, so what matters most is
// that nothing a user wrote can become markup of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { esc, inline, mdHtml, sharePage, sharePageSoon, endedPage } = require('../../lib/sharepage');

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
  assert.ok(html.includes('<footer>A read-only copy of a chat with AI. Answers can contain mistakes. This link works until 22 January 2026 at 12:00 UTC.</footer>'), html.slice(-300));
});

// The server can run in any time zone: the API in Docker and in the tests runs in UTC, one started by hand in the zone
// of its machine. The page writes its days on the calendar of UTC all the same: 12:00 UTC is already the next day at
// +12 and further east, and 23:30 UTC is in Brussels.
test('the days on the page do not hang on the time zone the server runs in', () => {
  const was = process.env.TZ;
  try {
    for (const tz of ['UTC', 'Europe/Brussels', 'America/Los_Angeles', 'Pacific/Pago_Pago', 'Asia/Tokyo', 'Pacific/Auckland', 'Pacific/Kiritimati']) {
      process.env.TZ = tz;
      for (const [at, day] of [[Date.UTC(2026, 0, 15, 12), '15 January 2026'], [Date.UTC(2026, 0, 15, 23, 30), '15 January 2026'], [Date.UTC(2026, 0, 15, 0, 30), '15 January 2026']]) {
        const html = sharePage({ ...share({ title: 'T', messages: [] }, at), endsAt: at + 7 * 864e5 });
        assert.ok(html.includes(`<span>Shared with Sleutel · ${day}</span>`), `${tz}, ${new Date(at).toISOString()}: ${html.slice(html.indexOf('<header>'), html.indexOf('</header>'))}`);
        assert.ok(html.includes('This link works until 22 January 2026'), `${tz}, ${new Date(at).toISOString()}: ${html.slice(html.indexOf('<footer>'))}`);
      }
    }
  } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
});

// The link ends at a moment, not at the end of a day: one made at 00:30 on 8 January in Brussels for a day works until
// 00:30 on the 9th there, which is 23:30 UTC on the 8th. The footer says the hour and its zone, as a visitor may be
// anywhere (and the page says nothing of where the person who shared it is).
test('the footer says until what hour of which day, in UTC, a link works', () => {
  const at = Date.UTC(2027, 0, 7, 23, 30), html = sharePage({ ...share({ title: 'T', messages: [] }, at), endsAt: at + 864e5 });
  assert.ok(html.includes('<footer>A read-only copy of a chat with AI. Answers can contain mistakes. This link works until 8 January 2027 at 23:30 UTC.</footer>'), html.slice(-300));
});

test('a copy without one keeps the footer of today', () => {
  const html = sharePage(share({ title: 'T', messages: [] }));
  assert.ok(html.includes('<footer>A read-only copy of a chat with AI. Answers can contain mistakes.</footer>'));
});

// A line no block takes must still move the page on: before, a line that started with '|' and did not end with one
// (a table row without its last bar) was no table row for the table branch, while the paragraph branch stopped at
// it, so mdHtml went round for ever and the API's only event loop with it, on every visit of the link. Each text
// runs in a child process with a time limit, because a loop never returns to fail the test.
const { spawnSync } = require('node:child_process');
const inChild = (fn, arg, ms = 10000) => {
  const src = `const m = require(${JSON.stringify(require.resolve('../../lib/sharepage'))}); const a = JSON.parse(process.argv[1]);
process.stdout.write(JSON.stringify((${fn})(m, a)));`;
  const r = spawnSync(process.execPath, ['-e', src, JSON.stringify(arg)], { timeout: ms, maxBuffer: 64 << 20, encoding: 'utf8' });
  assert.equal(r.signal, null, `did not return within ${ms} ms`); assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('mdHtml returns on every line no block takes, with the words of the line as text', () => {
  const texts = ['| a | b', '  |x', '|', 'Here is the table:\n| a | b\nmore', '#x', '>x', '-x', '1.x', '```py\nnever closed',
    '# a\u2028b', '| a \u2028 b |', '```js \u2028 x\u2028y\n```'];
  const html = inChild((m, a) => a.map(t => m.mdHtml(t)), texts);
  assert.equal(html[0], '<p>| a | b</p>');
  assert.equal(html[1], '<p>  |x</p>');
  assert.equal(html[2], '<p>|</p>');
  assert.equal(html[3], '<p>Here is the table:</p>\n<p>| a | b<br>more</p>');
  assert.deepEqual(html.slice(4, 8), ['<p>#x</p>', '<blockquote>x</blockquote>', '<p>-x</p>', '<p>1.x</p>']);
  assert.equal(html[8], '<div class="code"><div class="code-h">py</div><pre>never closed</pre></div>');
  for (const [k, w] of [[9, 'b'], [10, 'b'], [11, 'y']]) assert.ok(html[k].includes(w), html[k]);
  assert.equal(mdHtml('| a | b |\n|---|---|\n| 1 | 2 |'), '<div class="tw"><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table></div>');
});

// The link pattern let '[' into the label and ran the address on into the next link, so a chat full of '[' held the
// API's event loop for seconds to minutes on each visit (quadratic). Linear text takes a few milliseconds here; the
// limit leaves room for a loaded machine and is still far under what the old pattern took (15 s for 200,000 '[').
test('a shared chat of long runs of marks is drawn in linear time', () => {
  const runs = { '[': 200000, '[a': 100000, '[a](http://': 20000, '[a](https://x.test/': 20000, '*': 200000, '**': 100000, '`': 200000, '|': 200000,
    '#': 200000, '>': 200000, '-': 200000, '1.': 100000, '*a': 100000, '**a': 100000, '`a': 100000, '|a': 100000, ']': 200000, '](': 100000, '(': 200000 };
  const ms = inChild((m, a) => Object.fromEntries(Object.entries(a).map(([k, n]) => {
    const t0 = process.hrtime.bigint(); m.sharePage({ at: 0, owner: 'abc', chat: { title: 'T', messages: [{ role: 'assistant', text: k.repeat(n), files: [], model: '' }] } });
    return [k, Number(process.hrtime.bigint() - t0) / 1e6];
  })), runs, 120000);
  for (const [k, t] of Object.entries(ms)) assert.ok(t < 1000, `${JSON.stringify(k)} x ${runs[k]} took ${Math.round(t)} ms`);
});

test('links still work, and a link inside brackets links its inner words', () => {
  assert.equal(inline('[[nested](https://x.test)]'), '[<a href="https://x.test" rel="noopener noreferrer nofollow" target="_blank">nested</a>]');
  assert.equal(inline('[a](https://x.test/1) and [b](http://y.test/?q=2#z)'), '<a href="https://x.test/1" rel="noopener noreferrer nofollow" target="_blank">a</a> and <a href="http://y.test/?q=2#z" rel="noopener noreferrer nofollow" target="_blank">b</a>');
});

// The rest of the marks, checked the same way: a heading, a quote, a list item and a numbered item with a letter right
// after the mark, in one long line, within 200 ms (each takes a few milliseconds here). Then every mark on lines of its
// own, so that a later change of the loop over the lines cannot make it quadratic again: 100,000 lines of '|' are
// 100,000 paragraphs, about 100 ms here, while a loop that went over the lines again for each would take minutes.
test('the other marks, with a letter after them and on lines of their own, are drawn in linear time too', () => {
  const page = (m, text) => { const t0 = process.hrtime.bigint(); m.sharePage({ at: 0, owner: 'abc', chat: { title: 'T', messages: [{ role: 'assistant', text, files: [], model: '' }] } }); return Number(process.hrtime.bigint() - t0) / 1e6; };
  const oneLine = { '#a': 100000, '>a': 100000, '-a': 100000, '1.a': 66666 };
  const lined = ['[', '[a', '[a](http://', '*', '**', '`', '|', '#', '>', '-', '1.', '*a', '**a', '`a', '|a', '#a', '>a', '-a', '1.a', '- a', '> a', '# a', '1. a', '| a |', '| a', '```', ' ', 'a'];
  const ms = inChild(`(m, [one, lined]) => ({ one: Object.fromEntries(Object.entries(one).map(([k, n]) => [k, (${page})(m, k.repeat(n))])),
    lined: Object.fromEntries(lined.map(k => [k, (${page})(m, (k + '\\n').repeat(Math.floor(200000 / (k.length + 1))))])) })`, [oneLine, lined], 120000);
  for (const [k, t] of Object.entries(ms.one)) assert.ok(t < 200, `${JSON.stringify(k)} x ${oneLine[k]} took ${Math.round(t)} ms`);
  for (const [k, t] of Object.entries(ms.lined)) assert.ok(t < 1000, `${JSON.stringify(k + '\n')} on 200,000 characters took ${Math.round(t)} ms`);
});

// A long shared chat is made a message at a time (sharePageSoon), giving the event loop back after each message, so that
// one visit never holds the API for everyone else (shares.js answers a visit with it). The page is the same as the one
// made at once, a copy whose messages cannot be shown still cannot be, and the making ends with nothing as soon as stop()
// says so (the visitor left).
test('a shared chat is made a message at a time, giving the event loop a turn after each, into the same page', async () => {
  const messages = [];
  for (let k = 0; k < 30; k++) messages.push({ role: 'user', text: 'Question ' + k, files: ['f.txt'], model: '' }, { role: 'assistant', text: '| a | b |\n|---|---|\n| 1 | **2** |\n| no last bar\n' + k, files: [], model: 'claude-x' });
  const sh = share({ title: 'Long', messages });
  let turns = 0, making = true; const tick = () => { if (making) { turns++; setImmediate(tick); } };
  setImmediate(tick);
  let html; try { html = String(await sharePageSoon(sh)); } finally { making = false; }
  assert.equal(html, sharePage(sh));
  assert.ok(turns >= messages.length, `the loop had ${turns} turns while ${messages.length} messages were made`);
  assert.equal(String(await sharePageSoon(share({ title: 'T' }))), sharePage(share({ title: 'T' })));
  for (const bad of ['text', 5, {}, [null]]) await assert.rejects(sharePageSoon(share({ messages: bad })), TypeError, JSON.stringify(bad));
  let asked = 0;
  assert.equal(await sharePageSoon(sh, () => ++asked > 3), null); assert.equal(asked, 4);
});

// A copy of a chat of more than 500 messages keeps its last 500 (shares.js cleanOf), and the number of those before them
// (left): the page says so above the first message, in the look of its other notes. A copy made before (no left) and a
// left that is no whole number above 0 (damaged, or written by hand) show no such line.
test('a copy that left out the first messages of the chat says how many, above the first one', async () => {
  const messages = [{ role: 'user', text: 'message 101', files: [], model: '' }, { role: 'assistant', text: 'message 102', files: [], model: 'claude-x' }];
  const html = sharePage(share({ title: 'Long', messages, left: 100 }));
  const note = '<p class="left">The first 100 messages of this chat are not in this copy.</p>';
  assert.ok(html.includes(note), html.slice(html.indexOf('<main>'), html.indexOf('<main>') + 300));
  assert.ok(html.indexOf(note) < html.indexOf('message 101'));
  assert.ok(html.includes('.left{'), 'the line has a look of its own');
  assert.ok(sharePage(share({ title: 'Long', messages, left: 1 })).includes('<p class="left">The first message of this chat is not in this copy.</p>'));
  assert.equal(String(await sharePageSoon(share({ title: 'Long', messages, left: 100 }))), html);
  for (const left of [undefined, 0, -3, 1.5, '100', null, Infinity, NaN, [100], { n: 100 }]) {
    const page = sharePage(share({ title: 'Long', messages, ...(left === undefined ? {} : { left }) }));
    assert.equal(page.includes('class="left"'), false, JSON.stringify(left));
    assert.ok(page.includes('<main><div class="u">'), JSON.stringify(left));
  }
});

// IMPROVE3: a copy now keeps at most 8,000,000 characters of text (shares.js cleanOf), but a copy made before this holds
// up to 500 messages of up to 200,000 characters: it is read and drawn as it is, every message in order and no line about
// messages before, as it was drawn before.
test('a copy made before IMPROVE3, of 500 messages and no left, is drawn as before: every message, in order', async () => {
  const messages = Array.from({ length: 500 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i + 1} ` + 'w'.repeat(20000), files: [], model: i % 2 ? 'claude-x' : '' }));
  const sh = share({ title: 'Kept as it was', messages });
  const html = String(await sharePageSoon(sh));
  assert.equal(html, sharePage(sh));
  assert.equal(html.includes('class="left"'), false);
  let at = -1;
  for (let i = 1; i <= 500; i++) { const next = html.indexOf(`message ${i} `, at + 1); assert.ok(next > at, `message ${i} in its place`); at = next; }
});

// IMPROVE3 part 2, fix round: a copy keeps at most 8,000,000 characters of text, but its page can be several times
// that: each '"' is drawn as &quot;, each '|' of a table row as a cell of its own, and one character past Latin-1 makes
// every string of its message twice the size. sharePageSoon turns each message into bytes as soon as it is drawn, so the
// heap holds one message's HTML at a time, never the whole page in three copies (the parts, their join and the page
// around them); the answer is the same bytes as sharePage's page.
test('sharePageSoon gives the page as bytes, the same as sharePage, for text that is escaped, two-byte or in a table', async () => {
  const messages = [{ role: 'user', text: 'Tom & "Jerry" <b>\nnext line', files: ['a<b>.txt'], model: '' },
    { role: 'assistant', text: '| a | € |\n|---|---|\n| 1 | **2** |\n\n```js\nconst x = "😀";\n```', files: [], model: 'claude-x' },
    { role: 'user', text: 'Ünïcödé 日本語 and a lone \ud800 half', files: [], model: '' }];
  for (const sh of [share({ title: 'Ç & <T>', messages, left: 3 }), { ...share({ title: 'T', messages }), endsAt: Date.UTC(2027, 0, 8, 9) }, share({ title: 'Empty' })]) {
    const page = await sharePageSoon(sh);
    assert.ok(Buffer.isBuffer(page), 'bytes');
    assert.deepEqual(page, Buffer.from(sharePage(sh)));
  }
});
test('one view of the largest copy of escaped two-byte text fits in a heap of 96 MB', () => {
  const { spawnSync } = require('child_process'), file = require.resolve('../../lib/sharepage');
  // 40 messages of 200,000 characters (the 8,000,000 of a copy): one '€', then '"', which is drawn as &quot;.
  const script = `const { sharePageSoon } = require(${JSON.stringify(file)}); const text = '€' + '"'.repeat(199999);
    sharePageSoon({ at: 0, owner: 'abc', chat: { title: 'Big', left: 460, messages: Array.from({ length: 40 }, () => ({ role: 'assistant', text, files: [], model: 'm' })) } })
      .then(page => { process.stdout.write('drawn ' + page.length); });`;
  const r = spawnSync(process.execPath, ['--max-old-space-size=96', '-e', script], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, (r.stderr || '').split('\n').filter(l => /FATAL|heap/.test(l)).join(' ') || 'the child ended with ' + r.status + ' ' + r.signal);
  assert.match(r.stdout, /^drawn \d+$/);
  assert.ok(+r.stdout.split(' ')[1] > 48e6, 'the whole page was drawn: ' + r.stdout);
});

// IMPROVE5 note 7: a copy of one reply and the question before it (Share this reply: part) says so where the page says
// what it shows, above the messages; its title is the chat's, as any copy's. A copy of a chat says nothing of it.
test('the page of a copy of one reply says it is one reply from a chat, with the title of the chat', async () => {
  const sh = { at: Date.UTC(2026, 0, 15), part: true, chat: { title: 'Trip to Rome', messages: [{ role: 'user', text: 'Where to eat?', files: [] }, { role: 'assistant', text: 'Try Da Enzo.', model: 'claude-x' }] } };
  for (const html of [sharePage(sh), (await sharePageSoon(sh)).toString()]) {
    assert.ok(html.includes('<title>Trip to Rome · Sleutel</title>'), html.slice(0, 400));
    assert.ok(html.includes('<main><p class="left">One reply from a chat.</p><div class="u">'), html.slice(html.indexOf('<main>'), html.indexOf('<main>') + 200));
  }
  for (const other of [{ ...sh, part: undefined }, { ...sh, part: 'yes' }]) assert.equal(sharePage(other).includes('One reply from a chat'), false);
});
