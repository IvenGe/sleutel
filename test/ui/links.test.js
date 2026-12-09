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
