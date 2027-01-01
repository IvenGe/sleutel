'use strict';
// Reading the page a message links to (web/app/features/links.js): what of the page reaches the model. The server's
// reader is stood in for: the page's request to /api/fetch is answered with the page of these tests.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); await ui.use('anthropic', 'claude-haiku-5-5'); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The text of a page of a town, and the same page in the one form that ASP.NET WebForms puts around every page, with
// the hidden state of the form, a search box and a field for a question in it.
const CONTENT = `<h1>Opening hours</h1>
<p>The town hall is open from Monday to Friday, 9:00 to 12:30, and on Thursday evening from 17:00 to 19:30.</p>
<p>The recycling park is open from Tuesday to Saturday, 8:30 to 16:30. Bring your identity card.</p>`;
const FORM = `<form method="post" action="./hours.aspx" id="aspnetForm">
<div class="aspNetHidden"><input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="/wEPDwUKMTY1NDU2MTA1MmRk"></div>
<div class="search"><input type="text" name="q" value="Search this site"><select name="lang"><option>Nederlands</option><option>English</option></select><button type="submit">Go</button></div>
<div id="content">${CONTENT}</div>
<textarea name="question">Write your question here</textarea>
</form>`;
const page = body => `<!DOCTYPE html><html><head><title>Opening hours - Town hall</title></head><body>${body}</body></html>`;

test('a page that is wrapped in one form, as ASP.NET pages are, reaches the model with its text and without the controls of the form', async () => {
  await ui.page.route('**/api/fetch', route => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ url: route.request().postDataJSON().url, status: 200, type: 'text/html; charset=utf-8', text: page(FORM) }) }));
  await ui.say('say: It is open on weekdays.\n\nWhen is https://www.town.example/hours.aspx open?');
  await ui.reply(/open on weekdays/);
  const sent = JSON.stringify(app.model.requests.filter(r => r.body.stream).pop().body.messages);
  assert.match(sent, /<web_page url=\\"https:\/\/www\.town\.example\/hours\.aspx\\" title=\\"Opening hours - Town hall\\">/);
  assert.match(sent, /The town hall is open from Monday to Friday, 9:00 to 12:30/);
  assert.match(sent, /The recycling park is open from Tuesday to Saturday/);
  assert.doesNotMatch(sent, /VIEWSTATE|Search this site|Nederlands|Write your question here/);
});

test('a saved page in a form gives the same text as the page without it (files added to a project are read the same way)', async () => {
  const [plain, wrapped] = await ui.sl(async pages => { const { htmlToText } = await import('/app/features/links.js'); return pages.map(htmlToText); },
    [page(`<div id="content">${CONTENT}</div>`), page(FORM)]);
  assert.match(plain.text, /^# Opening hours\n\nThe town hall is open/);
  assert.deepEqual(wrapped, plain);
});

// A file cut at the size limit is no file a reader can open. Since IMPROVE2 the server refuses one (413, with words that
// say why); an older server answers it cut, as base64 with cut: true. Either way the step says the file was not read,
// and the model gets no half document.
const stepsOf = () => ui.page.evaluate(() => [...[...document.querySelectorAll('.msg-assistant')].pop().querySelectorAll('.step-row')].map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
test('a file larger than the limit is not read, also when an older server sends it cut', async () => {
  await ui.page.route('**/api/fetch', route => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ url: route.request().postDataJSON().url, status: 200, type: 'application/pdf', cut: true, base64: Buffer.from('%PDF-1.7 the first part only').toString('base64') }) }));
  await ui.say('say: The report is long.\n\nWhat does https://reports.example/annual.pdf say?');
  await ui.reply(/The report is long/);
  assert.ok((await stepsOf()).includes('Could not read reports.example | the file is larger than 8 MB, so it was not read'), JSON.stringify(await stepsOf()));
  const sent = JSON.stringify(app.model.requests.filter(r => r.body.stream).pop().body.messages);
  assert.doesNotMatch(sent, /"type":"document"/);
  assert.doesNotMatch(sent, /JVBERi0xLjcgdGhlIGZpcnN0/);
  // The server of this package refuses such a file: its words are the step's.
  await ui.page.unroute('**/api/fetch');
  await ui.page.route('**/api/fetch', route => route.fulfill({ status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'That file is larger than 8 MB, so it was not read.' }) }));
  await ui.say('say: Still long.\n\nAnd https://reports.example/other.pdf?');
  await ui.reply(/Still long/);
  assert.ok((await stepsOf()).includes('Could not read reports.example | That file is larger than 8 MB, so it was not read.'), JSON.stringify(await stepsOf()));
  // A server that reads many pages at once refuses a moment: its words are the step's too.
  await ui.page.unroute('**/api/fetch');
  await ui.page.route('**/api/fetch', route => route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'Many pages are being read on this server right now. Try again in a moment.' }) }));
  await ui.say('say: Busy.\n\nAnd https://reports.example/third.pdf?');
  await ui.reply(/Busy/);
  assert.ok((await stepsOf()).includes('Could not read reports.example | Many pages are being read on this server right now. Try again in a moment.'), JSON.stringify(await stepsOf()));
  await ui.page.unroute('**/api/fetch');
});

// IMPROVE3 note 10 (errors-3, recent-1): with a Sleutel server the page reads a link through it only. When the server
// answers with a page of nginx in its place, with the sign-in page of Cloudflare Access (a sign-in that ran out), or not
// at all, the step says so, in the form 'Could not read <host>: <reason>', and the linked site gets no request from the
// browser, which would tell it who reads it and fail anyway. Only a page without a Sleutel server reads a site straight
// from the browser, as before.
test('a link the Sleutel server cannot read now says why, and is never read straight from the browser while the page has a server', async () => {
  const page = ui.page, NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
  let direct = 0;
  await page.route('https://example.test/**', r => { direct++; return r.abort('blockedbyclient'); });
  const ANSWERS = [
    ['a page of nginx', r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX }), 'the Sleutel server did not answer properly (error 502); send the message again in a moment'],
    ['the sign-in page', r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Ffetch' }, body: '' }), 'you are signed out of this site; open this site in another tab to sign in again'],
    ['the API\'s own 401', r => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Not signed in through Cloudflare Access', detail: 'no header' }) }), 'you are signed out of this site; open this site in another tab to sign in again'],
    ['no answer', r => r.abort('connectionrefused'), 'the Sleutel server could not be reached'],
  ];
  try {
    for (const [what, answer, why] of ANSWERS) {
      await page.route('**/api/fetch', answer);
      await ui.say(`say: Noted ${what}.\n\nWhat is on https://example.test/a?`);
      await ui.reply(/Noted/);
      assert.deepEqual(await stepsOf(), ['Could not read example.test | ' + why], what);
      assert.equal(direct, 0, what + ': no request to the linked site');
      await page.unroute('**/api/fetch');
    }
  } finally { await page.unroute('**/api/fetch').catch(() => {}); await page.unroute('https://example.test/**'); }
  // A page without a Sleutel server (no account in this browser, and the server names nobody: the page is local): the
  // site is read straight from the browser, where it lets a browser read it. The page is loaded so, rather than told
  // that sync is off: a page of an account has a server also while sync is off (the next test; the fix round of
  // IMPROVE3 part 3 changed this half on purpose).
  const acct = await ui.sl(() => localStorage.getItem('sleutel.account'));
  await page.route('**/api/me', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await ui.sl(() => localStorage.removeItem('sleutel.account'));
  await page.reload();
  await page.waitForFunction(() => window.__sl && window.__sl.S, null, { timeout: 20000 });
  await page.route('**/api/fetch', r => r.abort('connectionrefused'));
  await page.route('https://example.test/**', r => { direct++; return r.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: page0('<h1>Notes</h1><p>The notes of the meeting are here.</p>') }); });
  try {
    const got = await ui.sl(async () => {
      const { SYNC } = await import('/app/core/sync.js'), { readLinks } = await import('/app/features/links.js');
      const last = { role: 'user', content: [{ type: 'text', text: 'What is on https://example.test/b?' }] }, steps = [];
      await readLinks({ id: 'no-server' }, [last], s => { steps.push(s); return s; }, () => {}, new AbortController().signal);
      return { on: SYNC.on(), account: localStorage.getItem('sleutel.account'), steps: steps.map(s => `${s.label} | ${s.reason}`), read: last.content.map(b => b.fileName || '').filter(Boolean), text: last.content[0].text };
    });
    assert.deepEqual([got.on, got.account], [false, null], 'a page without a server');
    assert.deepEqual(got.steps, ['Read example.test | Notes - Example']);
    assert.deepEqual(got.read, ['https://example.test/b']);
    assert.match(got.text, /The notes of the meeting are here\./);
    assert.equal(direct, 1);
  } finally {
    await page.unroute('**/api/fetch'); await page.unroute('https://example.test/**'); await page.unroute('**/api/me');
    await ui.sl(a => localStorage.setItem('sleutel.account', a), acct);
    await ui.reload();
  }
});

// The fix round of IMPROVE3 part 3: sync is on only once the start check of the server (/api/me) answered. A page of an
// account (this browser signed in to its server before) whose start check failed (the server not reached, a page of
// nginx in its place, or the sign-in page of Cloudflare Access) still has that server: a link is read through it only,
// the step says why it could not be, and the linked site gets no request from the browser.
test('a page of an account whose server did not answer at the load never reads a link straight from the browser', async () => {
  const page = ui.page;
  let direct = 0;
  await page.route('https://example.test/**', r => { direct++; return r.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: page0('<p>The text of the page is here and long enough.</p>') }); });
  try {
    for (const [what, me] of [['the server not reached', r => r.abort('connectionrefused')],
      ['a page of nginx', r => r.fulfill({ status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center></body></html>' })],
      ['the sign-in page', r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' })]]) {
      await page.route('**/api/me', me);
      await page.reload();
      await page.waitForFunction(() => window.__sl && window.__sl.S, null, { timeout: 20000 });
      await page.route('**/api/fetch', r => r.abort('connectionrefused'));
      try {
        const got = await ui.sl(async () => {
          const { SYNC } = await import('/app/core/sync.js'), { readLinks } = await import('/app/features/links.js');
          const last = { role: 'user', content: [{ type: 'text', text: 'What is on https://example.test/c?' }] }, steps = [];
          await readLinks({ id: 'account-page' }, [last], s => { steps.push(s); return s; }, () => {}, new AbortController().signal);
          return { on: SYNC.on(), account: !!localStorage.getItem('sleutel.account'), steps: steps.map(s => `${s.label} | ${s.reason}`), text: last.content[0].text };
        });
        assert.deepEqual([got.on, got.account], [false, true], what + ': a page of an account, not in sync');
        assert.deepEqual(got.steps, ['Could not read example.test | the Sleutel server could not be reached'], what);
        assert.doesNotMatch(got.text, /The text of the page is here/, what);
        assert.equal(direct, 0, what + ': no request to the linked site');
      } finally { await page.unroute('**/api/fetch'); await page.unroute('**/api/me'); }
    }
  } finally { await page.unroute('https://example.test/**'); await ui.reload(); }
});
const page0 = body => `<!DOCTYPE html><html><head><title>Notes - Example</title></head><body>${body}</body></html>`;

// A link inside a fenced code block (``` or ~~~, to its closing fence or to the end of the text) is code, not a page the
// person points at: the output and the error that Send the result to Sleutel and Ask about this put in code blocks are
// never read. A link outside a fence, and one in inline code, is read as before.
test('a link inside a fenced code block is not read; one outside it, or in inline code, is', async () => {
  const asked = [];
  await ui.page.route('**/api/fetch', route => { const url = route.request().postDataJSON().url; asked.push(url);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ url, status: 200, type: 'text/html', text: page0('<p>The text of the page is here and long enough to be read as a page of its own.</p>') }) }); });
  const reads = async () => (await stepsOf()).filter(s => /example\.test/.test(s));
  try {
    for (const [said, text] of [['Backticks.', 'look\n```\nhttps://example.test/x\n```'], ['Tildes.', 'look\n~~~text\nhttps://example.test/x\n~~~'],
      ['Unclosed.', 'Output:\n```\nfetched https://example.test/z and more']]) {
      await ui.say(`say: ${said}\n\n${text}`);
      await ui.reply(new RegExp(said));
      assert.deepEqual([asked, await reads()], [[], []], said + ': nothing was read, and no step says Reading example.test');
    }
    await ui.say('say: Outside.\n\nlook at https://example.test/x');
    await ui.reply(/Outside/);
    assert.deepEqual(asked, ['https://example.test/x']);
    assert.deepEqual(await reads(), ['Read example.test | Notes - Example']);
    await ui.say('say: Inline.\n\nlook at `https://example.test/y` too\n```\nhttps://example.test/z\n```');
    await ui.reply(/Inline/);
    assert.deepEqual(asked, ['https://example.test/x', 'https://example.test/y'], 'the link in inline code is read, the one in the block is not');
  } finally { await ui.page.unroute('**/api/fetch'); }
});

// A fenced block under a list item (indented) or in a quote is a code block as well: a log pasted under a bullet or
// quoted from someone else is not read.
test('a link in a fenced block under a list item or in a quote is not read; one after the block is', async () => {
  const asked = [];
  await ui.page.route('**/api/fetch', route => { const url = route.request().postDataJSON().url; asked.push(url);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ url, status: 200, type: 'text/html', text: page0('<p>The text of the page is here and long enough to be read as a page of its own.</p>') }) }); });
  try {
    for (const [said, text] of [['Listed.', '- The log of the list:\n\n    ```\n    GET https://example.test/list-log 500\n    ```'],
      ['Bullet.', '- ```\n  curl https://example.test/bullet-log\n  ```'], ['Numbered.', '1. ~~~\n   curl https://example.test/numbered-log\n   ~~~'],
      ['Quoted.', '> ```\n> curl https://example.test/quoted-log\n> ```']]) {
      await ui.say(`say: ${said}\n\n${text}`);
      await ui.reply(new RegExp(said));
      assert.deepEqual(asked, [], said + ': nothing was read');
    }
    await ui.say('say: After.\n\n> ```\n> curl https://example.test/quoted-log\n> ```\n\nThe page: https://example.test/after');
    await ui.reply(/After/);
    assert.deepEqual(asked, ['https://example.test/after'], 'the link after the quoted block is read');
  } finally { await ui.page.unroute('**/api/fetch'); }
});
