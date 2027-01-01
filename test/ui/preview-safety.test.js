'use strict';
// The previews of a reply (web/app/features/visuals.js). A page of HTML or an SVG is drawn still: its frame has
// sandbox allow-same-origin alone, so nothing of the page runs, and Sleutel reads and measures it. Its code runs only
// after Run scripts, in a frame with allow-scripts alone, which has an origin of its own and sees nothing of Sleutel.
// No frame ever has both: a page with both could take its sandbox off and read the chats and keys. A picture of a still
// page (PNG, PowerPoint, PDF, Slides as PNG) lets the page run first, as only a page that runs can draw it.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/preview-safety.test.js
// A still frame is read through the page (contentDocument), as Sleutel reads it; a frame that runs scripts through
// Playwright's frame.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { stack, open, done, sleep } = require('./lib');
const { fakePyodide } = require('./fake-pyodide');

// For ctx.addInitScript: what the page does to the sandbox and the page of each iframe, in the order it does it, in
// window.__frames: every sandbox value set ({ sandbox }) and every page given ({ page, sandbox: the sandbox the frame had
// at that moment, helper: whether the page has the script of Sleutel that measures it, py: whether it is the frame that
// runs Python }). The values of a frame that is put in the page with them are added as it comes in.
function recordFrames() {
  if (window !== top) return;
  const log = window.__frames = [], helper = v => /sleutelFrame/.test(String(v)), py = f => f.classList.contains('py-frame');
  const P = HTMLIFrameElement.prototype, E = Element.prototype, srcdoc = Object.getOwnPropertyDescriptor(P, 'srcdoc'), setAttr = E.setAttribute;
  Object.defineProperty(P, 'srcdoc', { ...srcdoc, set(v) { log.push({ page: true, sandbox: this.getAttribute('sandbox'), helper: helper(v), py: py(this) }); srcdoc.set.call(this, v); } });
  E.setAttribute = function (name, v) {
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'sandbox') log.push({ sandbox: String(v), py: py(this) });
    if (this instanceof HTMLIFrameElement && String(name).toLowerCase() === 'srcdoc') log.push({ page: true, sandbox: this.getAttribute('sandbox'), helper: helper(v), py: py(this) });
    return setAttr.call(this, name, v);
  };
  // Any other way (the sandbox property, an iframe in parsed HTML): every value it had, from a MutationObserver.
  const seen = f => log.push({ sandbox: f.getAttribute('sandbox'), came: true });
  new MutationObserver(rs => { for (const r of rs) {
    if (r.type === 'attributes') log.push({ sandbox: r.oldValue, was: true });
    else for (const n of r.addedNodes) if (n.nodeType === 1) { if (n.tagName === 'IFRAME') seen(n); n.querySelectorAll('iframe').forEach(seen); }
  } }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['sandbox'], attributeOldValue: true });
}

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.ctx.addInitScript(recordFrames); await ui.reload();
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const FENCE = '```';
const RUN = 'Let this page run its code. It cannot see your chats or keys, but it may still reach the internet.';
let n = 0;
// Puts a chat with a question and this reply in the page as if it had been stored, and opens it. Gives the chat's id.
const put = async text => {
  const id = 'ps' + (++n) + Date.now().toString(36);
  await ui.sl(([id, text]) => {
    const sl = window.__sl, at = Date.now();
    sl.chats.push({ id, title: 'Preview ' + id, titled: true, createdAt: at, updatedAt: at,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Draw it.' }] }, { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.saveChats(); sl.openChat(id);
  }, [id, text]);
  return id;
};
const openChat = id => ui.sl(id => window.__sl.openChat(id), id);
// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// The previews of the open chat, once there are count of them, each scrolled into sight once so that it loads.
async function previews(count) {
  await page.waitForFunction(c => document.querySelectorAll('#thread .vis-frame').length === c, count);
  await page.evaluate(async () => { for (const f of document.querySelectorAll('#thread .vis-frame')) { f.scrollIntoView({ block: 'nearest' }); await new Promise(r => setTimeout(r, 100)); } });
}
const card = i => page.locator('#thread .vis').nth(i);
// What fn gives for the page of the i-th preview, read from Sleutel's own page; fn gets null when Sleutel cannot read
// it (a page that runs its scripts has an origin of its own) or it is not loaded yet. The address is read from the
// frame's location: a page can have an element named URL, which document.URL then gives.
async function still(i, fn) {
  const doc = await page.evaluateHandle(i => { const f = document.querySelectorAll('#thread .vis-frame')[i], d = f && f.contentDocument; return d && f.contentWindow.location.href === 'about:srcdoc' ? d : null; }, i);
  try { return await doc.evaluate(fn); } finally { await doc.dispose(); }
}
// The Playwright frame of the i-th preview, for a page that runs its scripts.
const running = async i => (await page.locator('#thread .vis-frame').nth(i).elementHandle()).contentFrame();
const sandboxOf = i => page.evaluate(i => document.querySelectorAll('#thread .vis-frame')[i].getAttribute('sandbox'), i);
const helperIn = i => page.evaluate(i => /sleutelFrame/.test(document.querySelectorAll('#thread .vis-frame')[i].srcdoc), i);
// The buttons above the i-th preview, with their tooltips.
const bar = i => card(i).evaluate(c => [...c.querySelectorAll(':scope > .code-head > .code-tools > button')].map(b => b.innerText.trim() + (b.title ? ` (${b.title})` : '')));
const runScripts = i => card(i).locator('button', { hasText: /^Run scripts$/ }).click();
const heights = () => page.$$eval('#thread .vis-frame', fs => fs.map(f => Math.round(f.getBoundingClientRect().height)));
const toastIs = text => page.waitForFunction(t => document.getElementById('toast').textContent === t, text, { timeout: 30000 });
// The one preview of the open chat, drawn again by how: its frame is marked first, and this waits until a new frame
// stands in its place. Gives what how gives.
async function drawnAgain(how) {
  await page.evaluate(() => { document.querySelector('#thread .vis-frame').dataset.old = '1'; });
  const out = await how();
  await page.waitForFunction(() => { const f = document.querySelectorAll('#thread .vis-frame'); return f.length === 1 && !f[0].dataset.old; });
  await previews(1);
  return out;
}
// The page of the i-th preview, with a div#out that says 'static' until its script makes it say 'ran': still (Sleutel
// reads it, its script did not run, Run scripts comes first) or running (allow-scripts alone, its script ran, and no
// Run scripts).
async function stillNow(i, what) {
  assert.equal(await until(() => still(i, d => d && d.getElementById('out') && d.getElementById('out').textContent), `${what}: the still page`), 'static', what);
  assert.equal(await sandboxOf(i), 'allow-same-origin', what);
  assert.equal((await bar(i))[0], `Run scripts (${RUN})`, what);
}
async function runsNow(i, what) {
  assert.equal(await sandboxOf(i), 'allow-scripts', what);
  assert.ok(!(await bar(i)).some(b => b.startsWith('Run scripts')), `${what}: no Run scripts once the page runs`);
  const frame = await running(i);
  await until(() => frame.evaluate(() => !!document.getElementById('out') && document.getElementById('out').textContent === 'ran').catch(() => false), `${what}: the script of the page to run`);
}
const PAGE = '<div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>';

test('an html preview draws still: its script runs only after Run scripts', async () => {
  await put('A page.\n\n' + FENCE + 'html run.html\n<div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>\n' + FENCE);
  await previews(1);
  assert.equal(await until(() => still(0, d => d && d.getElementById('out') && d.getElementById('out').textContent), 'the still page'), 'static');
  await sleep(600);
  assert.equal(await still(0, d => d.getElementById('out').textContent), 'static', 'the script of the page did not run');
  assert.equal(await sandboxOf(0), 'allow-same-origin');
  assert.equal(await helperIn(0), false, 'no script of Sleutel is put in a still page');
  assert.equal((await bar(0))[0], `Run scripts (${RUN})`, 'Run scripts is first in the bar');

  await runScripts(0);
  assert.equal(await sandboxOf(0), 'allow-scripts');
  const frame = await running(0);
  assert.equal(await until(() => frame.evaluate(() => document.getElementById('out') && document.getElementById('out').textContent === 'ran').catch(() => false), 'the script to run'), true);
  assert.equal(await still(0, d => !!d), false, 'Sleutel cannot reach into a page that runs');
  assert.ok(!(await bar(0)).some(b => b.startsWith('Run scripts')), 'once the page runs, the button is gone');
  assert.equal(await helperIn(0), true, 'a page that runs is measured by the script of Sleutel');
});

test('an svg with a script draws without running it', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="60" onload="document.getElementById(\'t\').textContent += \' and its onload\'">'
    + '<text id="t" x="10" y="30">static</text><script>document.getElementById("t").textContent = "ran"</script></svg>';
  await put('A drawing.\n\n' + FENCE + 'svg\n' + svg + '\n' + FENCE);
  await previews(1);
  assert.equal(await until(() => still(0, d => d && d.getElementById('t') && d.getElementById('t').textContent), 'the still drawing'), 'static');
  await sleep(600);
  assert.deepEqual(await still(0, d => [d.getElementById('t').textContent, d.querySelectorAll('script').length]), ['static', 1], 'nothing ran, and the one script is the drawing\'s own');
  assert.equal(await sandboxOf(0), 'allow-same-origin');
  assert.equal((await bar(0))[0], `Run scripts (${RUN})`);

  // From the keyboard: the button is gone once pressed, and the focus goes on to the next one.
  await card(0).locator('button', { hasText: /^Run scripts$/ }).focus(); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.closest('.code-tools') && document.activeElement.innerText.trim()), 'Code');
  const frame = await running(0);
  assert.equal(await until(() => frame.evaluate(() => document.getElementById('t').textContent).catch(() => ''), 'the drawing to run'), 'ran and its onload');
  assert.equal(await sandboxOf(0), 'allow-scripts');
});

test('no frame on the page has both allow-scripts and allow-same-origin', async () => {
  const from = await page.evaluate(() => window.__frames.length), py = await fakePyodide(ui.ctx);
  await put('Three pictures.\n\n' + FENCE + 'html page.html\n<div id="out">static</div><script>document.getElementById("out").textContent = "ran"</script>\n' + FENCE + '\n\nNext.\n\n'
    + FENCE + 'svg\n<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><text x="10" y="40">An svg</text></svg>\n' + FENCE + '\n\nNext.\n\n'
    + FENCE + 'mermaid\ngraph TD; Start-->Done\n' + FENCE + '\n\nAnd the numbers.\n\n' + FENCE + 'python\nprint("counted")\n' + FENCE);
  await previews(3);
  // The Python of the reply runs in a frame of its own (features/python.js).
  await page.locator('#thread button[title="Run this Python code in your browser"]').click();
  await page.waitForFunction(() => { const t = document.querySelector('#thread .run-out .run-text'); return !!t && t.textContent === 'counted\n'; });
  await py.stop();
  await until(() => still(0, d => d && !!d.getElementById('out')), 'the html page');
  await until(() => still(1, d => d && !!d.querySelector('svg text')), 'the svg');
  const diagram = await running(2);
  await until(() => diagram.evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram');
  assert.deepEqual(await Promise.all([0, 1, 2].map(sandboxOf)), ['allow-same-origin', 'allow-same-origin', 'allow-scripts'], 'Mermaid draws with its code; the others are still');
  // During Run scripts and after it, and when the chat is drawn again.
  await runScripts(0); await runScripts(1);
  const html = await running(0);
  await until(() => html.evaluate(() => document.getElementById('out').textContent === 'ran').catch(() => false), 'the page to run');
  await ui.sl(() => window.__sl.renderAll()); await previews(3); await sleep(800);
  const log = await page.evaluate(f => window.__frames.slice(f), from);
  const now = await page.evaluate(() => [...document.querySelectorAll('iframe')].map(f => f.getAttribute('sandbox')));
  const values = [...log.map(x => x.sandbox), ...now];
  const both = v => /(^|\s)allow-scripts(\s|$)/i.test(v || '') && /(^|\s)allow-same-origin(\s|$)/i.test(v || '');
  assert.deepEqual(values.filter(both), [], 'no frame had both');
  assert.ok(values.includes('allow-same-origin') && values.includes('allow-scripts'), 'the record saw a still frame and one that runs: ' + JSON.stringify(values));
  // Each page is given to a frame that already has the sandbox for it: a still page without Sleutel's script, a page
  // with it (that one runs) and the page of the Python frame under allow-scripts alone.
  const pages = log.filter(x => x.page);
  assert.ok(pages.length >= 6, `the three pages, the two that run and the Python frame: ${pages.length}`);
  assert.deepEqual(log.filter(x => x.py && x.sandbox !== undefined && !x.page).map(x => x.sandbox), ['allow-scripts'], 'the Python frame got its sandbox once');
  assert.equal(pages.filter(p => p.py).length, 1, 'and its page once');
  for (const p of pages) assert.equal(p.sandbox, p.helper || p.py ? 'allow-scripts' : 'allow-same-origin', JSON.stringify(p));
});

test('a still preview has the height of its page and a wide page is fitted to the width', async () => {
  await put('A card and a slide.\n\n' + FENCE + 'html card.html\n<div style="height:240px;background:#9bd">A card of 240 px</div>\n' + FENCE + '\n\nAnd a slide.\n\n'
    + FENCE + 'html deck.html\n<!doctype html><html><head><style>body{margin:0}.slide{display:block;width:1280px;height:720px;overflow:hidden;background:#246;color:#fff}</style></head>'
    + '<body><section class="slide"><h1>One</h1></section></body></html>\n' + FENCE);
  await previews(2);
  // What the slide's page looks like now: its zoom, its width and the frame's, and whether anything is cut off at the side.
  const slide = () => still(1, d => d && d.body && { zoom: parseFloat(d.body.style.zoom) || 1, inner: d.defaultView.innerWidth, wide: d.documentElement.scrollWidth,
    drawn: d.querySelector('section.slide').getBoundingClientRect().height });
  await until(async () => { const s = await slide(); return s && s.zoom < 1; }, 'the slide to be fitted');
  await sleep(2000);                                   // the page is fitted again after 0.4 and 1.5 s
  assert.deepEqual([await sandboxOf(0), await sandboxOf(1)], ['allow-same-origin', 'allow-same-origin']);
  const fitted = async () => {
    const s = await slide(), h = await heights();
    assert.ok(Math.abs(s.zoom - (s.inner - 2) / 1280) < 0.005, `zoomed to the width of the frame: ${JSON.stringify(s)}`);
    assert.ok(s.wide <= s.inner, `nothing is cut off at the side: ${JSON.stringify(s)}`);
    assert.ok(Math.abs(s.drawn - 720 * s.zoom) <= 1, `the slide is drawn at that zoom: ${JSON.stringify(s)}`);
    assert.ok(Math.abs(h[1] - (Math.ceil(720 * s.zoom) + 2)) <= 2, `the frame is as high as the slide: ${h[1]} px for ${JSON.stringify(s)}`);
    return s;
  };
  const first = await fitted(), h = await heights();
  assert.ok(Math.abs(h[0] - (240 + 16 + 2)) <= 2, `the card of 240 px and the margins of its page: ${h[0]} px`);
  assert.ok((await bar(1)).some(b => b.startsWith('PowerPoint (1) (')), 'the slide is counted: ' + (await bar(1)).join(', '));
  assert.ok(!(await bar(0)).some(b => b.startsWith('PowerPoint')), 'a page without slides has no PowerPoint');
  // A narrower window, then Full screen: the page is fitted again each time.
  const size = page.viewportSize();
  try {
    await page.setViewportSize({ width: 900, height: size.height });
    await until(async () => { const s = await slide(); return s && s.inner < first.inner - 50 && Math.abs(s.zoom - (s.inner - 2) / 1280) < 0.005; }, 'the slide to be fitted to the narrower window');
    await sleep(300); await fitted();
  } finally { await page.setViewportSize(size); }
  await until(async () => { const s = await slide(); return s && Math.abs(s.inner - first.inner) <= 1 && Math.abs(s.zoom - first.zoom) < 0.005; }, 'the slide to be fitted to the window again');
  await card(1).locator('button', { hasText: /^Full screen$/ }).click();
  await until(async () => { const s = await slide(); return s && s.inner > first.inner + 50 && Math.abs(s.zoom - Math.min(1, (s.inner - 2) / 1280)) < 0.005; }, 'the slide to be fitted to the full screen');
  await card(1).locator('button', { hasText: /^Close$/ }).click();
  await until(async () => { const s = await slide(); return s && Math.abs(s.zoom - first.zoom) < 0.005; }, 'the slide to be fitted to its card again');
});

test('PNG of a still preview switches it to scripts and downloads a picture', async () => {
  await put('A card.\n\n' + FENCE + 'html card.html\n<div style="padding:12px;font:14px sans-serif;background:#fff">A card</div>\n' + FENCE);
  await previews(1);
  await until(() => still(0, d => d && /A card/.test(d.body.textContent)), 'the card');
  assert.equal(await sandboxOf(0), 'allow-same-origin');
  const png = card(0).locator('button', { hasText: /^PNG$/ }), download = page.waitForEvent('download', { timeout: 60000 });
  await png.click();
  // While the picture is made, the button that was clicked says so: the bar is not drawn anew under it.
  assert.equal(await card(0).locator('button', { hasText: /^Making PNG…$/ }).count(), 1);
  const file = await download;
  assert.equal(file.suggestedFilename(), 'card.png');
  assert.deepEqual([...fs.readFileSync(await file.path()).subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG file');
  await toastIs('card.png downloaded');
  assert.equal(await sandboxOf(0), 'allow-scripts');
  assert.ok(!(await bar(0)).some(b => b.startsWith('Run scripts')), 'the page runs now');
  // The picture let the page run, as Run scripts does: drawn again, it runs at once rather than turning still. Drawn whole
  // (renderThread()): renderAll keeps the frame of a message that did not change.
  await drawnAgain(() => ui.sl(async () => (await import('/app/ui/thread.js')).renderThread()));
  assert.equal(await sandboxOf(0), 'allow-scripts', 'drawn again, the page still runs');
  assert.ok(!(await bar(0)).some(b => b.startsWith('Run scripts')), 'and Run scripts does not come back');
});

test('PowerPoint of a still slide deck switches it to scripts and downloads the slides', async () => {
  await put('Slides.\n\n' + FENCE + 'html deck.html\n<!doctype html><html><head><style>body{margin:0}.slide{display:block;width:1280px;height:720px;overflow:hidden;background:#fff;margin:0 0 12px}</style></head>'
    + '<body><section class="slide"><h1>One</h1></section><section class="slide"><h1>Two</h1></section></body></html>\n' + FENCE);
  await previews(1);
  const pp = card(0).locator('button', { hasText: /^PowerPoint \(2\)$/ });
  await pp.waitFor({ timeout: 20000 });
  assert.equal(await sandboxOf(0), 'allow-same-origin');
  const download = page.waitForEvent('download', { timeout: 90000 });
  await pp.click();
  assert.equal((await download).suggestedFilename(), 'deck.pptx');
  await toastIs('deck.pptx downloaded');
  assert.equal(await sandboxOf(0), 'allow-scripts');
});

// Run scripts holds for the session, for that block of that chat: every way the chat is drawn again shows the page
// running at once, also when the chat is a new object with the same id, as a pull from the server puts in its place.
// A reload forgets it.
test('a preview the person started keeps running after a redraw, a chat switch and a chat object replaced as a sync pull does, and starts still after a reload', async () => {
  const id = await put('A page.\n\n' + FENCE + 'html keep.html\n' + PAGE + '\n' + FENCE);
  await previews(1); await stillNow(0, 'at first');
  await runScripts(0); await runsNow(0, 'after Run scripts');

  // Drawn whole (renderThread()): renderAll keeps the frame of a message that did not change.
  await drawnAgain(() => ui.sl(async () => (await import('/app/ui/thread.js')).renderThread()));
  await runsNow(0, 'drawn again');

  await drawnAgain(async () => {
    await put('No picture in this one.');
    await page.waitForFunction(() => !document.querySelector('#thread .vis-frame'));
    await openChat(id);
  });
  await runsNow(0, 'after another chat was open');

  const replaced = await drawnAgain(() => ui.sl(id => {
    const sl = window.__sl, i = sl.chats.findIndex(c => c.id === id), was = sl.chats[i];
    sl.chats[i] = JSON.parse(JSON.stringify(was)); sl.renderAll();
    return sl.current() !== was && sl.current().id === id;
  }, id));
  assert.equal(replaced, true, 'the open chat is a new object');
  await runsNow(0, 'with a copy of the chat in its place');
  // A page that runs from the start of its card runs as one that was switched does: never with both.
  const both = await page.evaluate(() => [...document.querySelectorAll('iframe')].map(f => f.getAttribute('sandbox')));
  assert.ok(!both.some(v => /allow-scripts/.test(v || '') && /allow-same-origin/.test(v || '')), 'no frame has both: ' + JSON.stringify(both));

  await ui.reload(); await openChat(id); await previews(1);
  await stillNow(0, 'after a reload');
});

test('two chats with the same page keep their own choice', async () => {
  const text = 'The same page.\n\n' + FENCE + 'html same.html\n' + PAGE + '\n' + FENCE;
  const a = await put(text); await previews(1); await stillNow(0, 'the first chat');
  await runScripts(0); await runsNow(0, 'the first chat after Run scripts');
  const b = await put(text); await previews(1); await stillNow(0, 'the second chat, with the same page');
  await openChat(a); await previews(1); await runsNow(0, 'back in the first chat');
  await openChat(b); await previews(1); await stillNow(0, 'back in the second chat');
});

// A Mermaid diagram runs at once, as Mermaid draws with code. Mermaid 10.9.1 measures a label of a sequence diagram
// that holds $$ by putting it into the page as HTML without cleaning it: the policy of a diagram's page lets only
// Sleutel's own two scripts and the two library files run, so such a label runs nothing. A diagram with a formula still
// draws and still gives its picture.
test('a Mermaid label with HTML in it runs no code of the reply, and a diagram with a formula still draws and downloads', async () => {
  await page.evaluate(() => { window.__ran = []; addEventListener('message', e => { if (e.data && e.data.ran) window.__ran.push(e.data.ran); }); });
  const H = what => '<img src=x onerror="parent.postMessage({ran:`' + what + '`},`*`)">';
  await put('A diagram.\n\n' + FENCE + 'mermaid\nsequenceDiagram\n    participant A as Alice' + H('actor') + '$$x$$\n    A->>Bob: Hi' + H('message') + '$$y$$\n    Note right of Bob: N' + H('note') + '$$z$$\n' + FENCE);
  await previews(1);
  const frame = await running(0);
  await until(() => frame.evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram');
  assert.equal(await sandboxOf(0), 'allow-scripts');
  await sleep(1500);
  assert.deepEqual(await page.evaluate(() => window.__ran), [], 'no label ran code');
  await put('A formula.\n\n' + FENCE + 'mermaid\nsequenceDiagram\n    Alice->>Bob: Hi $$x^2$$\n    Bob-->>Alice: Yes\n' + FENCE);
  await previews(1);
  const formula = await running(0);
  await until(() => formula.evaluate(() => !!document.querySelector('pre.mermaid svg')).catch(() => false), 'the diagram with a formula');
  const download = page.waitForEvent('download', { timeout: 60000 });
  await card(0).locator('button', { hasText: /^PNG$/ }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), 'diagram.png');
  assert.deepEqual([...fs.readFileSync(await file.path()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'a PNG file');
  await toastIs('diagram.png downloaded');
});

// A still page is read from Sleutel's own page. Its elements' names can stand in for what a document has (<img
// name="querySelectorAll">, two <img name="body">, <img name="URL">): Sleutel reads the document as it is, so such a page
// is measured and counted as any other, with no error in Sleutel's page.
test('a still page with elements named as parts of a document is measured as any other', async () => {
  const e0 = ui.errors.length;
  await put('Three pages.\n\n' + FENCE + 'html deck.html\n<img name="querySelectorAll"><style>body{margin:0}.slide{display:block;width:1280px;height:720px;overflow:hidden;background:#246;color:#fff}</style><section class="slide">One</section>\n' + FENCE
    + '\n\nNext.\n\n' + FENCE + 'html wide.html\n<img name="URL"><div style="height:200px;width:3000px;background:#9bd">wide</div>\n' + FENCE
    + '\n\nNext.\n\n' + FENCE + 'html bodies.html\n<img name="body"><img name="body"><div style="height:200px;background:#fd9">two bodies</div>\n' + FENCE);
  await previews(3);
  await until(async () => (await bar(0)).some(b => b.startsWith('PowerPoint (1)')), 'the slide to be counted while still');
  await until(() => still(1, d => d && d.body && parseFloat(d.body.style.zoom) < 1 && d.documentElement.scrollWidth <= d.defaultView.innerWidth), 'the wide page to be fitted while still');
  await until(async () => (await heights())[2] < 300, 'the page with two bodies to be measured');
  await sleep(1600);
  assert.deepEqual(await Promise.all([0, 1, 2].map(sandboxOf)), ['allow-same-origin', 'allow-same-origin', 'allow-same-origin']);
  await ui.sl(() => window.__sl.renderAll()); await previews(3); await sleep(1600);
  assert.deepEqual(ui.errors.slice(e0).filter(e => /PAGE ERROR/.test(e)), [], 'no error in Sleutel\'s page, also after a redraw');
  // Counted while still, the slide is also made into PowerPoint by the page that runs.
  const download = page.waitForEvent('download', { timeout: 90000 });
  await card(0).locator('button', { hasText: /^PowerPoint \(1\)$/ }).click();
  assert.equal((await download).suggestedFilename(), 'deck.pptx');
  await toastIs('deck.pptx downloaded');
});

// The helper of a page that runs follows its body as it grows (a ResizeObserver): a still page is followed from
// Sleutel's page the same way, also when its width stays the same.
test('a still page that grows later is fitted again', async () => {
  await put('A page that grows.\n\n' + FENCE + 'html grow.html\n<style>@keyframes grow{from{height:60px}to{height:700px}}#g{height:60px;background:#9bd;animation:grow .4s 2.5s forwards}</style><div id="g">grows</div>\n' + FENCE);
  await previews(1);
  await until(async () => (await heights())[0] < 120, 'the page before it grows');
  await until(async () => (await heights())[0] > 700, 'the frame to follow the page', 10000);
  assert.equal(await sandboxOf(0), 'allow-same-origin');
});

// PNG, PowerPoint, PDF and Slides as PNG let a still page run first: the buttons say so, as Run scripts does.
test('the picture buttons of a still page say that the page runs its code first', async () => {
  await put('Slides.\n\n' + FENCE + 'html tips.html\n<!doctype html><html><head><style>body{margin:0}.slide{display:block;width:1280px;height:720px;overflow:hidden;background:#fff}</style></head>'
    + '<body><section class="slide"><h1>One</h1></section></body></html>\n' + FENCE);
  await previews(1);
  await until(async () => (await bar(0)).some(b => b.startsWith('PowerPoint (1)')), 'the slide to be counted');
  const FIRST = ' The page runs its code first.';
  assert.deepEqual((await bar(0)).slice(4), [`PNG (Download as a picture.${FIRST})`, `PowerPoint (1) (Download the slides as PowerPoint.${FIRST})`,
    `PDF (Download the slides as PDF.${FIRST})`, `Slides as PNG (Download each slide as a picture.${FIRST})`]);
  await runScripts(0);
  await until(async () => (await bar(0)).some(b => b.startsWith('PowerPoint (1)')), 'the slide to be counted by the page that runs');
  assert.deepEqual((await bar(0)).slice(3), ['PNG (Download as a picture)', 'PowerPoint (1) (Download the slides as PowerPoint)', 'PDF (Download the slides as PDF)', 'Slides as PNG (Download each slide as a picture)']);
});

const NOTE = 'Previews show the page still. Run scripts lets its code run in a closed box: it cannot see your chats or keys, but it may still reach the internet. Images are made by OpenAI with your own key.';
test('the Create menu says what Run scripts allows', async () => {
  await page.click('#attach'); await page.waitForSelector('.menu');
  await page.locator('.menu button', { hasText: /^Create/ }).first().click();
  const line = page.locator('.menu button', { hasText: /^Dashboard or web page/ }).first();
  await line.waitFor();
  try {
    assert.equal(await line.locator('.menu-sub').textContent(), 'Interactive after Run scripts');
    assert.deepEqual(await page.$$eval('.menu .menu-note', ns => ns.map(n => n.textContent)), [NOTE]);
  } finally {
    for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu')); i++) await page.keyboard.press('Escape');
  }
});

test('the page logged no errors', () => {
  // A still page that has a script: the browser says it did not run it. The labels of the Mermaid test above: their
  // picture is refused and their onerror= too.
  const said = [/^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/,
    /^Loading the image 'http:\/\/127\.0\.0\.1:\d+\/x' violates the following Content Security Policy directive: "img-src data: blob:"\. The action has been blocked\.$/,
    /^Executing inline event handler violates the following Content Security Policy directive 'script-src 'nonce-[0-9a-f]{32}' https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/mermaid\/10\.9\.1\/mermaid\.min\.js https:\/\/cdn\.jsdelivr\.net\/npm\/html-to-image@1\.11\.11\/dist\/html-to-image\.js'\./];
  assert.deepEqual(ui.errors.filter(e => !said.some(r => r.test(e))), []);
});

// IMPROVE4 note 18 (errors-6): a picture of a preview that could not be made says why in words of its own. A picture tool
// that could not load (html-to-image in the frame, the PowerPoint tool in the page) says to check the connection; a page
// whose picture failed with no words of its own says which picture could not be made from it, never 'undefined'. Seen
// failing before the cure: 'the picture tool could not be loaded', 'load' (the probe verify2/v-visuals of the review of
// 0cd4726) and 'undefined'. After the test of the page's errors, as these requests fail on purpose: the test checks what
// the page said itself. The tools are loaded once a page: the page is loaded again first, so that the PowerPoint tool an
// earlier test loaded is asked for anew.
test('a picture of a preview that could not be made says why, and which picture', async () => {
  const TOOL_DOWN = 'The picture tool could not load. Check your internet connection and try again.';
  const button = (label, i = 0) => card(i).locator('button', { hasText: new RegExp('^' + label.replace(/[()]/g, '\\$&') + '$') });
  const says = async (label, i = 0) => {
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await button(label, i).click();
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent, null, { timeout: 60000 });
    return page.evaluate(() => document.getElementById('toast').textContent);
  };
  await ui.reload();
  const had = ui.errors.length;
  // The picture tool of the frame does not load.
  await put('A card.\n\n' + FENCE + 'html card.html\n<div style="padding:12px;font:14px sans-serif;background:#fff">A card</div>\n' + FENCE);
  await previews(1);
  const noTool = r => r.abort('connectionrefused');
  await ui.ctx.route(/html-to-image/, noTool);
  try { assert.equal(await says('PNG'), TOOL_DOWN, 'PNG without its tool'); } finally { await ui.ctx.unroute(/html-to-image/, noTool); }
  // The PowerPoint tool of the page does not load.
  const DECK = '<!doctype html><html><head><style>body{margin:0}.slide{display:block;width:1280px;height:720px;overflow:hidden;background:#fff;margin:0 0 12px}</style></head>'
    + '<body><section class="slide"><h1>One</h1></section></body></html>';
  await put('Slides.\n\n' + FENCE + 'html deck.html\n' + DECK + '\n' + FENCE);
  await previews(1);
  await button('PowerPoint (1)').waitFor({ timeout: 20000 });
  await ui.ctx.route(/pptxgen/, noTool);
  try { assert.equal(await says('PowerPoint (1)'), TOOL_DOWN, 'PowerPoint without its tool'); } finally { await ui.ctx.unroute(/pptxgen/, noTool); }
  // A page whose picture fails with no words of its own: its script puts a picture tool of its own in the place of
  // html-to-image, which refuses every picture.
  const FAILS = '<script>window.htmlToImage = { toPng: function () { return Promise.reject(); } };</script>';
  await put('A card.\n\n' + FENCE + 'html card.html\n<div style="padding:12px;font:14px sans-serif;background:#fff">A card</div>' + FAILS + '\n' + FENCE);
  await previews(1);
  assert.equal(await says('PNG'), 'The picture could not be made from this page.');
  await put('Slides.\n\n' + FENCE + 'html deck.html\n' + DECK.replace('</body>', FAILS + '</body>') + '\n' + FENCE);
  await previews(1);
  await button('PowerPoint (1)').waitFor({ timeout: 20000 });
  assert.equal(await says('PowerPoint (1)'), 'The slides could not be made from this page.');
  assert.equal(await says('PDF'), 'The PDF could not be made from this page.');
  assert.equal(await says('Slides as PNG'), 'The pictures of the slides could not be made from this page.');
  // The tools that were refused on purpose, and the script of a still page, are all the page said.
  assert.deepEqual(ui.errors.slice(had).filter(e => !/^Failed to load resource|^Blocked script execution in 'about:srcdoc'/.test(e)), []);
});
