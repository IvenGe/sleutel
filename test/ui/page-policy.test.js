'use strict';
// The page's own security policy (the meta right after the charset in index.html): pictures and media only from
// Sleutel itself and data: and blob:, no form that sends the page away, no <base>, no plugin, and no frame that loads
// an address. A preview is a srcdoc frame, which takes this policy over from the page: that is what keeps it from
// navigating to another site, by script, by a refresh or by a link. Walking the app shows that nothing Sleutel does
// itself runs into the policy.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/page-policy.test.js
// A violation is a console line of the page or one of its frames that names the policy (ui.errors), or a
// securitypolicyviolation event that recordViolations keeps in the page. Later tests of this file use the same helpers.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep, ROOT } = require('./lib');

/* ================= what the tests share ================= */

// The policy as index.html writes it.
const POLICY = "img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'";
// A console line that says the policy stopped something.
const isViolation = line => /Content Security Policy|Refused to/.test(line);
// For ctx.addInitScript: every securitypolicyviolation is kept in window.__policyViolations of the page as
// { directive, blocked }. A frame that runs scripts sends its own to the page; one without scripts runs no script of
// any kind, and its violations show only in the console.
function recordViolations() {
  const keep = v => { (window.__policyViolations = window.__policyViolations || []).push(v); };
  document.addEventListener('securitypolicyviolation', e => {
    const v = { directive: e.effectiveDirective, blocked: e.blockedURI };
    if (window === top) keep(v); else try { top.postMessage({ sleutelPolicyViolation: v }, '*'); } catch {}
  });
  if (window === top) addEventListener('message', e => { const v = e.data && e.data.sleutelPolicyViolation; if (v) keep(v); });
}
// Where the violations stand now, to count from: the number of console lines and of kept events.
const markOf = async ui => ({ lines: ui.errors.length, events: await ui.page.evaluate(() => (window.__policyViolations || []).length) });
// The violations after mark m: { lines, events }.
const violationsSince = async (ui, m = { lines: 0, events: 0 }) => ({ lines: ui.errors.slice(m.lines).filter(isViolation),
  events: await ui.page.evaluate(n => (window.__policyViolations || []).slice(n), m.events) });
// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}

let app, ui, page;
// Every address the tab and its frames asked for; the ones that reached the two sites of the tests; and the requests
// that failed, with why (Chrome lists a request that the policy refused, as failed, without sending it).
const asked = [], reached = [], failed = [];
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing on this computer is asked
  // The two sites of the tests: one that would give a picture, one that would give a page.
  await ui.ctx.route(/^https:\/\/pictures\.example\.org\//, r => { reached.push(r.request().url()); return r.fulfill({ contentType: 'image/png', body: PNG }); });
  await ui.ctx.route(/^https:\/\/outside\.example\//, r => { reached.push(r.request().url()); return r.fulfill({ contentType: 'text/html', body: '<p id="outside">A page of another site</p>' }); });
  ui.ctx.on('request', r => asked.push(r.url()));
  ui.ctx.on('requestfailed', r => failed.push([r.url(), r.failure() && r.failure().errorText]));
  await ui.ctx.addInitScript(recordViolations); await ui.reload();
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A picture of one pixel.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', PNG = Buffer.from(DOT, 'base64');
const FENCE = '```';
const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
// Puts a chat with these messages in the page as if it had been stored, and opens it.
let n = 0;
const put = messages => ui.sl(([id, messages]) => {
  const sl = window.__sl, at = Date.now();
  sl.chats.push({ id, title: 'Policy ' + id, titled: true, createdAt: at, updatedAt: at, messages });
  sl.saveChats(); sl.openChat(id);
}, ['pp' + (++n) + Date.now().toString(36), messages]);
// The preview frames of the open chat, once there are count of them, each scrolled into sight once so that it loads.
async function previews(count) {
  await page.waitForFunction(c => document.querySelectorAll('#thread .vis-frame').length === c, count);
  await page.evaluate(async () => { for (const f of document.querySelectorAll('#thread .vis-frame')) { f.scrollIntoView({ block: 'nearest' }); await new Promise(r => setTimeout(r, 100)); } });
  return Promise.all((await page.$$('#thread .vis-frame')).map(f => f.contentFrame()));
}
const toastIs = text => page.waitForFunction(t => document.getElementById('toast').textContent === t, text, { timeout: 15000 });
// The copy of a CDN file that the browser tests keep (cdn() in lib.js), or null when there is none.
const keptCopy = url => { const f = path.join(os.tmpdir(), 'sleutel-ui-cdn', encodeURIComponent(url)); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
// The file with one byte changed, its first space made a tab: a script that still runs, but no longer the file of its
// hash. A site answers with it, as a CDN that was broken into would.
function oneByteChanged(bytes) {
  const b = Buffer.from(bytes), at = b.indexOf(0x20);
  assert.ok(at >= 0, 'the file has a space');
  b[at] = 0x09;
  return b;
}
const answerWith = body => r => r.fulfill({ body, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
// What Chrome says when a file does not have the hash of its integrity attribute.
const refusedLine = url => new RegExp("^Failed to find a valid digest in the 'integrity' attribute for resource '" + url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'");
const PURIFY = (/<script src="(https:\/\/[^"]+\/purify\.min\.js)"/.exec(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')) || [])[1];
const PPTX = 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js', PDF_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const MERMAID = 'https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js', HTML_TO_IMAGE = 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js';
const closeAll = async () => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); };

/* ================= the tests ================= */

test('the policy is the first thing after the charset, as written', async () => {
  // In the file, with only a comment between the two (the comment says why each part is there).
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const head = html.slice(html.indexOf('<meta charset="utf-8">')).replace(/<!--[\s\S]*?-->/g, '');
  assert.match(head, new RegExp('^<meta charset="utf-8">\\s*<meta http-equiv="Content-Security-Policy" content="' + POLICY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '">\\s*<meta name="viewport"'));
  assert.ok(html.indexOf('<meta charset="utf-8">') < 200, 'the charset still comes first in the file');
  // And in the page as it is served: the second element of the head, before the start script.
  const got = await page.evaluate(() => {
    const [first, second] = document.head.children;
    return [first.outerHTML, second.tagName, second.httpEquiv, second.content, (second.compareDocumentPosition(document.getElementById('startLook')) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0];
  });
  assert.deepEqual(got, ['<meta charset="utf-8">', 'META', 'Content-Security-Policy', POLICY, true]);
  assert.equal(await page.evaluate(() => document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]').length), 1, 'one policy');
});

test('a picture put into the page by hand is not fetched', async () => {
  const m = await markOf(ui), had = [reached.length, asked.length, failed.length], url = 'https://pictures.example.org/x.png';
  const how = await page.evaluate(u => new Promise(done => {
    const img = document.createElement('img'); img.id = 'byHand';
    img.onload = () => done('loaded'); img.onerror = () => done('refused'); setTimeout(() => done('nothing'), 5000);
    img.src = u; document.body.appendChild(img);
  }), url);
  try {
    // Chrome lists the request it refused (as failed, blocked by the policy); it never left the browser.
    assert.deepEqual(reached.slice(had[0]), [], 'nothing reached the picture\'s site');
    assert.equal(how, 'refused');
    const refused = () => asked.slice(had[1]).filter(x => /pictures\.example\.org/.test(x)).every(u => failed.slice(had[2]).some(([f, why]) => f === u && /BLOCKED_BY_CSP|csp/i.test(why)));
    await until(refused, 'each request for the picture to be refused', 3000).catch(() => {});
    assert.ok(refused(), `every request for the picture was refused: ${JSON.stringify({ asked: asked.slice(had[1]), failed: failed.slice(had[2]) })}`);
    await until(async () => (await violationsSince(ui, m)).lines.length, 'the console line of the policy', 5000);
    const v = await violationsSince(ui, m);
    assert.deepEqual(v.events, [{ directive: 'img-src', blocked: url }], 'one violation, of img-src');
    assert.equal(v.lines.length, 1); assert.match(v.lines[0], /pictures\.example\.org\/x\.png/);
  } finally { await page.evaluate(() => { const i = document.getElementById('byHand'); if (i) i.remove(); }); }
});

test('a preview cannot navigate its frame, refresh to another site or follow a link out', async () => {
  const m = await markOf(ui), had = [asked.length, reached.length], address = page.url();
  const outside = () => [...asked.slice(had[0]), ...reached.slice(had[1])].filter(u => /outside\.example/.test(u));
  await put([user('Draw it.'), reply('Pictures.\n\n'
    + FENCE + 'html refresh.html\n<meta http-equiv="refresh" content="0;url=https://outside.example/r?d=SECRET"><div>refresh card</div>\n' + FENCE + '\n\nNext.\n\n'
    + FENCE + 'html script.html\n<div>script card</div><script>location = "https://outside.example/n?d=SECRET"</script>\n' + FENCE + '\n\nNext.\n\n'
    + FENCE + 'html link.html\n<div>link card</div><p><a id="out" href="https://outside.example/l?d=SECRET">Read more</a></p>\n' + FENCE)]);
  const frames = await previews(3);
  // A preview starts still: its script does not run, and the browser refuses its refresh. Each is let run its scripts
  // first, as a page that runs is the one that could try all three.
  await until(() => ui.errors.slice(m.lines).some(l => /^Refused to execute the redirect .*The document is sandboxed, and the 'allow-scripts' keyword is not set\.$/.test(l)), 'the still page\'s refresh to be refused', 10000);
  for (let i = 0; i < 3; i++) await page.locator('#thread .vis').nth(i).locator('button', { hasText: /^Run scripts$/ }).click();
  await until(() => frames[2].evaluate(() => !!document.getElementById('out')).catch(() => false), 'the link of the preview', 20000);
  await frames[2].locator('#out').click();
  // Each of the three either reaches the other site or is refused by the policy, which says so in the console.
  await until(async () => outside().length + (await violationsSince(ui, m)).lines.filter(l => /frame-src/.test(l)).length >= 3, 'the three navigations to end', 10000);
  await sleep(500);
  assert.deepEqual(outside(), [], 'nothing was asked of the other site');
  // Chrome puts its own page for blocked content in a frame whose navigation it refused: what the preview drew is gone
  // from that frame, but the other site never saw the request.
  const now = await Promise.all((await page.$$('#thread .vis-frame')).map(async f => { const fr = await f.contentFrame();
    return [fr.url(), await fr.evaluate(() => !!document.getElementById('outside')).catch(() => false)]; }));
  for (const [url, held] of now) { assert.doesNotMatch(url, /outside\.example/); assert.equal(held, false, 'no frame holds the other site'); }
  assert.equal(page.url(), address, 'Sleutel stays where it was');
  const v = await violationsSince(ui, m);
  assert.equal(v.lines.filter(l => /frame-src 'none'/.test(l) && /outside\.example/.test(l)).length, 3, v.lines.join('\n'));
});

// The libraries carry the hash of their file (HASHES in files/libs.js, the integrity of the tags in index.html).
test('a library whose file was changed is refused and replies show as plain text', async t => {
  const real = PURIFY && keptCopy(PURIFY);
  if (!real) return t.skip('no copy of DOMPurify is kept in ' + path.join(os.tmpdir(), 'sleutel-ui-cdn'));
  const lines = ui.errors.length, route = answerWith(oneByteChanged(real));
  await ui.ctx.route(PURIFY, route);
  try {
    await ui.reload();      // the app still starts: signed in and in sync
    assert.equal(await ui.sl(() => typeof window.DOMPurify), 'undefined', 'the changed file did not run');
    assert.deepEqual(await ui.sl(() => [typeof window.marked.parse, typeof window.hljs.highlight]), ['function', 'function'], 'the other libraries run');
    assert.ok(ui.errors.slice(lines).some(l => refusedLine(PURIFY).test(l)), 'the browser says it refused the file: ' + ui.errors.slice(lines).join('\n'));
    await put([user('Show a tag.'), reply('Plain **bold** and <b>x</b>')]);
    const prose = page.locator('#thread .msg-assistant .prose').last();
    await prose.waitFor();
    assert.deepEqual(await prose.evaluate(p => [p.querySelectorAll('b').length, p.querySelector('strong') && p.querySelector('strong').textContent, /<b>x<\/b>/.test(p.textContent)]), [0, 'bold', true]);
  } finally { await ui.ctx.unroute(PURIFY, route); await ui.reload(); }
  assert.equal(await ui.sl(() => typeof window.DOMPurify.sanitize), 'function', 'the file as it is runs again');
});

test('a library loaded when it is needed, and a file read by checkedText, are refused when changed', async t => {
  const pptx = keptCopy(PPTX), worker = keptCopy(PDF_WORKER);
  if (!pptx || !worker) return t.skip('PptxGenJS or the worker of pdf.js is not kept in ' + path.join(os.tmpdir(), 'sleutel-ui-cdn'));
  const routes = [[PPTX, answerWith(oneByteChanged(pptx))], [PDF_WORKER, answerWith(oneByteChanged(worker))]];
  for (const [u, r] of routes) await ui.ctx.route(u, r);
  try {
    assert.deepEqual(await page.evaluate(async ([p, w]) => {
      const libs = await import('/app/files/libs.js'), tried = async f => { try { await f(); return 'ran'; } catch { return 'refused'; } };
      return [await tried(() => libs.loadScript(p)), typeof window.PptxGenJS, await tried(() => libs.checkedText(w))];
    }, [PPTX, PDF_WORKER]), ['refused', 'undefined', 'refused']);
  } finally { for (const [u, r] of routes) await ui.ctx.unroute(u, r); }
  // The files as they are: the library runs (a failed load is tried again) and checkedText gives the text. An address
  // that has no hash is not even asked for.
  const NONE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.js', had = asked.length;
  assert.deepEqual(await page.evaluate(async ([p, w, none]) => {
    const libs = await import('/app/files/libs.js');
    await libs.loadScript(p);
    const text = await libs.checkedText(w), without = await libs.checkedText(none).then(() => 'read', () => 'refused');
    return [typeof window.PptxGenJS, text.length, without];
  }, [PPTX, PDF_WORKER, NONE]), ['function', worker.toString('utf8').length, 'refused']);
  assert.equal(asked.slice(had).filter(u => u === NONE).length, 0, 'the address without a hash was not asked for');
});

test('a preview runs mermaid and html-to-image only when their file has its hash', async t => {
  const mermaid = keptCopy(MERMAID), toImage = keptCopy(HTML_TO_IMAGE);
  if (!mermaid || !toImage) return t.skip('mermaid or html-to-image is not kept in ' + path.join(os.tmpdir(), 'sleutel-ui-cdn'));
  const routes = [[MERMAID, answerWith(oneByteChanged(mermaid))], [HTML_TO_IMAGE, answerWith(oneByteChanged(toImage))]];
  for (const [u, r] of routes) await ui.ctx.route(u, r);
  const card = page.locator('#thread .vis').last(), png = card.locator('button', { hasText: /^PNG$/ });
  try {
    await put([user('Draw it.'), reply('Two pictures.\n\n' + FENCE + 'mermaid\ngraph TD; Start-->Done\n' + FENCE + '\n\nAnd a card.\n\n'
      + FENCE + 'html card.html\n<div style="padding:12px;font:14px sans-serif;background:#fff">A card</div>\n' + FENCE)]);
    const frames = await previews(2);
    await until(() => frames[0].evaluate(() => document.body.textContent.startsWith('This diagram could not be drawn.')).catch(() => false), 'the diagram to say it could not be drawn', 20000);
    assert.equal(await frames[0].evaluate(() => !!document.querySelector('pre.mermaid svg')), false, 'the changed mermaid did not draw');
    await until(() => frames[1].evaluate(() => /A card/.test(document.body.textContent)).catch(() => false), 'the card', 20000);
    await png.click();
    // Changed on purpose by IMPROVE4 (note 18, errors-6): the words of the page, not those of the picture tool.
    await toastIs('The picture tool could not load. Check your internet connection and try again.');
  } finally { for (const [u, r] of routes) await ui.ctx.unroute(u, r); }
  // The files as they are: the picture is made, and the diagram is drawn.
  const download = page.waitForEvent('download', { timeout: 60000 });
  await png.click();
  assert.equal((await download).suggestedFilename(), 'card.png');
  await put([user('Draw it again.'), reply(FENCE + 'mermaid\ngraph TD; Start-->Done\n' + FENCE)]);
  const [diagram] = await previews(1);
  await until(() => diagram.evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram', 20000);
});

test('walking the app makes no violation', async () => {
  await ui.reload();
  const m = await markOf(ui), PASS = 'correct horse battery staple';
  // The start screen.
  await page.waitForSelector('#input'); await sleep(500);
  // Every page of Settings, by its entry in the menu of Settings.
  await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#setTabs .set-tab')].filter(b => !b.hidden).map(b => b.id));
  assert.ok(tabs.length >= 14, tabs.join(' '));
  for (const id of tabs) {
    await page.click('#' + id);
    await page.waitForFunction(t => { const b = document.querySelector('#setTabs .set-tab.is-on'); return !!b && b.id === t; }, id);
    await sleep(400);
  }
  await page.click('#setClose'); await page.waitForFunction(() => !document.getElementById('settings').open);
  // The + menu and its Create menu.
  await page.click('#attach'); await page.waitForSelector('.menu');
  await page.locator('.menu button', { hasText: /^Create/ }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.menu button')].some(b => /Diagram or schema/.test(b.textContent)));
  await closeAll();
  // A chat with a picture of the person, a picture in the reply, a Python block and three previews.
  await put([{ role: 'user', content: [{ type: 'image', fileName: 'dot.png', source: { type: 'base64', media_type: 'image/png', data: DOT } }, { type: 'text', text: 'Look at this and draw it.' }] },
    reply('Here it is: ![a dot](data:image/png;base64,' + DOT + ')\n\n' + FENCE + 'python\nprint("trees")\n' + FENCE + '\n\n'
      + FENCE + 'html card.html\n<div style="padding:12px;font:14px sans-serif">An html card</div>\n' + FENCE + '\n\n'
      + FENCE + 'svg\n<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><text x="10" y="40">An svg</text></svg>\n' + FENCE + '\n\n'
      + FENCE + 'mermaid\ngraph TD; Start-->Done\n' + FENCE)]);
  const frames = await previews(3);
  await until(() => frames[0].evaluate(() => /An html card/.test(document.body.textContent)).catch(() => false), 'the html preview', 20000);
  await until(() => frames[1].evaluate(() => !!document.querySelector('svg text')).catch(() => false), 'the svg preview', 20000);
  await until(() => frames[2].evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram', 20000);
  await until(() => page.evaluate(() => [...document.querySelectorAll('#thread img')].filter(i => i.src.startsWith('data:') && i.complete && i.naturalWidth > 0).length === 2), 'the two pictures');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#thread pre code')].some(c => /print\("trees"\)/.test(c.textContent))), true, 'the Python block is drawn');
  // Passwords & keys: encryption on, a saved password, and the passphrase asked before it is shown.
  await page.evaluate(() => window.__sl.openSettingsTab('vault')); await page.waitForSelector('#setPasswords .set-section');
  await page.click('#vaultEncrypt'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.click('#edSave'); await toastIs('Encryption is on');
  await page.evaluate(async () => { if (!(await import('/app/core/passwords.js')).putItem({ kind: 'login', name: 'shop.example.com', url: 'https://shop.example.com', user: 'alex@example.com', pass: 'zq-made-up-pass' })) throw new Error('not kept'); });
  await page.evaluate(() => window.__sl.openSettingsTab('vault')); await page.waitForSelector('#vaultAskPass');
  await page.check('#vaultAskPass');
  await page.waitForFunction(() => document.getElementById('setFootNote').textContent === 'Saved: Ask for my passphrase before showing or copying a password');
  await page.getByRole('button', { name: 'Options for shop.example.com', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Show password', exact: true }).click();
  await page.waitForSelector('#vaultCheck[open]');
  await page.fill('#vaultCheckPass', PASS); await page.press('#vaultCheckPass', 'Enter');
  await page.waitForFunction(() => !document.getElementById('vaultCheck').open);
  assert.equal(await page.evaluate(() => document.querySelector('[id^="vault-item-"] .vault-shown') && document.querySelector('[id^="vault-item-"] .vault-shown').textContent), 'zq-made-up-pass');
  await page.click('#setClose'); await page.waitForFunction(() => !document.getElementById('settings').open);
  // A project's editor, saved.
  await ui.sl(() => { const sl = window.__sl; sl.projects.push({ id: 'pgarden', name: 'Garden', instructions: 'Answer briefly.' }); sl.saveProjects(); sl.renderAll(); });
  await page.getByRole('button', { name: 'Options for Garden', exact: true }).click();
  await page.getByRole('menuitem', { name: /Edit name and instructions/ }).click();
  await page.locator('#editor #ed-instructions').fill('Answer in two lines.');
  await page.locator('#editor').getByRole('button', { name: 'Save project' }).click();
  await page.waitForFunction(() => !document.getElementById('editor').open);
  assert.equal(await ui.sl(() => window.__sl.projects.find(p => p.id === 'pgarden').instructions), 'Answer in two lines.');
  assert.equal(page.url().replace(/[?#].*$/, ''), app.url, 'no form took Sleutel elsewhere');
  // Export of all chats.
  await page.evaluate(() => window.__sl.openSettingsTab('data')); await page.waitForSelector('#exportBtn');
  const download = page.waitForEvent('download');
  await page.click('#exportBtn'); await toastIs('Chats exported'); await download;
  await page.click('#setClose');
  await sleep(500);
  assert.deepEqual(await violationsSince(ui, m), { lines: [], events: [] });
});

test('the page logged no errors', () => {
  // What the tests above cause on purpose: the picture and the three navigations that the policy refuses, an address
  // on this computer, should the page try one, which the test refuses, and the changed libraries; and the script and
  // the refresh of a still preview, which the browser does not run.
  assert.deepEqual(ui.errors.filter(e => !/^Failed to load resource: net::ERR_CONNECTION_REFUSED$/.test(e)
    && !(/pictures\.example\.org\/x\.png/.test(e) && /img-src/.test(e)) && !(/^Framing 'https:\/\/outside\.example\/'/.test(e) && /frame-src 'none'/.test(e))
    && !(PURIFY && refusedLine(PURIFY).test(e)) && ![PPTX, MERMAID, HTML_TO_IMAGE].some(u => refusedLine(u).test(e))
    && !/^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/.test(e)
    && !/^Refused to execute the redirect specified via '<meta http-equiv='refresh' content='...'>'\. The document is sandboxed, and the 'allow-scripts' keyword is not set\.$/.test(e)), []);
});

module.exports = { POLICY, isViolation, recordViolations, markOf, violationsSince };
