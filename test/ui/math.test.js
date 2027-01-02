'use strict';
// Formulas in a reply drawn as math (web/app/ui/math.js finds them, ui/markdown.js draws them with KaTeX once the HTML
// of the reply is safe). Markdown takes the backslashes of TeX for escapes: \[ \begin{pmatrix} a & b \\ c & d
// \end{pmatrix} \{x\} \] showed as [ \begin{pmatrix} a & b \ c & d \end{pmatrix} {x} ]. KaTeX comes from cdnjs, with
// the hash of files/libs.js, the first time a reply has a formula; without it a formula shows as it was written.
// The KaTeX files are answered here from the copy the browser tests keep, and only from there.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/math.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep, CDN, ROOT } = require('./lib');

const NO_CDN = process.env.SLEUTEL_NO_CDN === '1' && 'SLEUTEL_NO_CDN=1: no library is loaded, KaTeX neither';
const KATEX = 'https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.19.2/', KATEX_JS = KATEX + 'katex.min.js', KATEX_CSS = KATEX + 'katex.min.css';
const FONTS = ['AMS-Regular', 'Caligraphic-Bold', 'Caligraphic-Regular', 'Fraktur-Bold', 'Fraktur-Regular', 'Main-Bold', 'Main-BoldItalic', 'Main-Italic',
  'Main-Regular', 'Math-BoldItalic', 'Math-Italic', 'SansSerif-Bold', 'SansSerif-Italic', 'SansSerif-Regular', 'Script-Regular', 'Size1-Regular',
  'Size2-Regular', 'Size3-Regular', 'Size4-Regular', 'Typewriter-Regular'].map(f => `fonts/KaTeX_${f}.woff2`);
const kept = url => path.join(CDN, encodeURIComponent(url));
// How the copy is made, through the proxy of the machine when it has one (curl reads HTTPS_PROXY).
const SEED = `for f in katex.min.js katex.min.css ${FONTS.join(' ')}; do U=${KATEX}$f; `
  + `curl -sSf -o "${CDN}/$(node -p 'encodeURIComponent(process.argv[1])' "$U")" "$U"; done`;
const TYPE = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

let app, ui, page;
const asked = [], dialogs = [];      // every address the tab asked for; every dialog a page opened
let hold = null;                     // while set, the answer to katex.min.js waits for hold.promise
let changed = null;                  // bytes that katex.min.js is answered with in place of the kept file
async function katexFiles(route) {
  const url = route.request().url();
  if (url === KATEX_JS && hold) await hold.promise;
  const body = url === KATEX_JS && changed ? changed : fs.existsSync(kept(url)) ? fs.readFileSync(kept(url)) : null;
  if (!body) return route.abort().catch(() => {});
  await route.fulfill({ body, contentType: TYPE[path.posix.extname(new URL(url).pathname)] || 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } }).catch(() => {});
}
// katex.min.js waits until the function this gives is called.
const holdKatex = () => { let release; const promise = new Promise(r => { release = r; }); hold = { promise }; return () => { hold = null; release(); }; };

// For ctx.addInitScript, as test/ui/page-policy.test.js keeps them (a test file that requires another runs its tests):
// every securitypolicyviolation is kept in window.__policyViolations.
function recordViolations() {
  const keep = v => { (window.__policyViolations = window.__policyViolations || []).push(v); };
  document.addEventListener('securitypolicyviolation', e => {
    const v = { directive: e.effectiveDirective, blocked: e.blockedURI };
    if (window === top) keep(v); else try { top.postMessage({ sleutelPolicyViolation: v }, '*'); } catch {}
  });
  if (window === top) addEventListener('message', e => { const v = e.data && e.data.sleutelPolicyViolation; if (v) keep(v); });
}
// What Chrome says when a file does not have the hash of its integrity attribute.
const refusedLine = url => new RegExp("^Failed to find a valid digest in the 'integrity' attribute for resource '" + url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "'");
// The file with one byte changed, its first space made a tab: a script that still runs, but no longer the file of its hash.
function oneByteChanged(bytes) { const b = Buffer.from(bytes), at = b.indexOf(0x20); assert.ok(at >= 0, 'the file has a space'); b[at] = 0x09; return b; }

before(async () => {
  if (NO_CDN) return;
  const missing = [KATEX_JS, KATEX_CSS, KATEX + 'fonts/KaTeX_Main-Regular.woff2'].filter(u => !fs.existsSync(kept(u)));
  if (missing.length) throw new Error(`KaTeX is not kept in ${CDN} (${missing.join(', ')}). Keep it with:\n${SEED}`);
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  // After open(): the route added last is asked first, before the one of lib.js for the whole CDN.
  await ui.ctx.route(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/KaTeX\//, katexFiles);
  ui.ctx.on('request', r => asked.push(r.url()));
  page.on('dialog', d => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await ui.ctx.addInitScript(recordViolations); await ui.reload();
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
const it = (name, opts, fn) => test(name, { ...(fn ? opts : {}), skip: NO_CDN }, fn || opts);

const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
let n = 0;
// Puts a chat with a question and this reply in the page as if it had been stored, and opens it. Gives its id.
const put = (text, more = {}) => ui.sl(([id, text, more]) => {
  const sl = window.__sl, at = Date.now();
  sl.chats.push({ id, title: 'Math ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] },
    { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }], ...more });
  if (!more.private) sl.saveChats();
  sl.openChat(id);
  return id;
}, ['mt' + (++n) + Date.now().toString(36), text, more]);
// What fn finds in the prose of the last reply.
const prose = (fn, arg) => page.locator('#thread .msg-assistant .prose').last().evaluate(fn, arg);
const proseHas = sel => page.waitForFunction(s => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return !!p && !!p.querySelector(s); }, sel, { timeout: 20000 });
const katexIn = () => page.waitForFunction(() => !!window.katex && typeof window.katex.renderToString === 'function', null, { timeout: 20000 });
async function until(see, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
// The classes that the style of index.html names, but for the rules of this package (which are about KaTeX's boxes).
const PAGE_CLASSES = (() => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  let css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const at = css.indexOf('/* ==== math-tables ==== */');
  if (at >= 0) { const next = css.indexOf('/* ==== ', at + 10); css = css.slice(0, at) + (next >= 0 ? css.slice(next) : ''); }
  return [...new Set([...css.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(m => m[1]))];
})();
const MATRIX = '\\[ \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\{x\\} \\]', MATRIX_TEX = '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\{x\\}';

it('a formula is drawn as math, inline and on a line of its own', async () => {
  await put(`The area is $\\pi r^2$.\n\n${MATRIX}`);
  await page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math .katex').length === 2; }, null, { timeout: 20000 });
  const got = await prose(p => [...p.querySelectorAll('.math')].map(m => ({ display: m.classList.contains('is-display'), source: m.dataset.math,
    tex: m.querySelector('annotation[encoding="application/x-tex"]').textContent, cells: m.querySelectorAll('mtd').length })));
  assert.deepEqual(got, [{ display: false, source: '$\\pi r^2$', tex: '\\pi r^2', cells: 0 }, { display: true, source: MATRIX, tex: MATRIX_TEX, cells: 4 }]);
  assert.equal(await prose(p => p.querySelectorAll('code.math-src').length), 0, 'no formula is left as written');
  assert.deepEqual([KATEX_JS, KATEX_CSS].map(u => asked.filter(a => a === u).length), [1, 1], 'each KaTeX file is asked for once');
  const tags = await page.evaluate(async ([js, css]) => {
    const { HASHES } = await import('/app/files/libs.js'), s = document.querySelector(`script[src="${js}"]`), l = document.querySelector(`link[rel="stylesheet"][href="${css}"]`);
    return [[s.integrity, s.crossOrigin, HASHES[js]], [l.integrity, l.crossOrigin, HASHES[css]]];
  }, [KATEX_JS, KATEX_CSS]);
  for (const [integrity, cors, hash] of tags) { assert.match(hash, /^sha384-/); assert.deepEqual([integrity, cors], [hash, 'anonymous']); }
});

// A guard: this is as it was before formulas were drawn.
it('dollar amounts, escapes and code stay as they were written', async () => {
  await put('It costs $5 and $10, or $5/$10, $5-$10, between $5 and$10, $ 5, US$5 and a lone $.\n\nEscaped: \\$5.\n\nIn code: `$x$`.\n\n'
    + '```\nlet y = $y$;\n```\n\n    indented $z$ code\n');
  const got = await prose(p => ({ math: p.querySelectorAll('.math, code.math-src').length, text: p.innerText, codes: [...p.querySelectorAll('code')].map(c => c.textContent.trim()) }));
  assert.equal(got.math, 0, 'no formula');
  assert.match(got.text, /It costs \$5 and \$10, or \$5\/\$10, \$5-\$10, between \$5 and\$10, \$ 5, US\$5 and a lone \$\./);
  assert.match(got.text, /Escaped: \$5\./);
  assert.deepEqual(got.codes, ['$x$', 'let y = $y$;', 'indented $z$ code']);
});

it('with KaTeX blocked a formula shows its source in a code span', async () => {
  const block = r => r.abort();
  await ui.ctx.route(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/KaTeX\//, block);
  try {
    await ui.reload();
    await put(`The matrix:\n\n${MATRIX}`);
    await proseHas('code.math-src');
    await sleep(500);
    assert.deepEqual(await prose(p => [...p.querySelectorAll('code.math-src')].map(c => [c.className, c.textContent])), [['math-src is-display', MATRIX]], 'shown as written, backslashes and all');
    assert.equal(await prose(p => p.querySelectorAll('.katex, .math').length), 0);
  } finally { await ui.ctx.unroute(/^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/KaTeX\//, block); await ui.reload(); }
});

it('a KaTeX file that was changed is refused and the formula shows its source', async () => {
  const lines = ui.errors.length;
  changed = oneByteChanged(fs.readFileSync(kept(KATEX_JS)));
  try {
    await ui.reload();
    await put('Changed: $x^2$.');
    await until(() => ui.errors.slice(lines).some(l => refusedLine(KATEX_JS).test(l)), 'the browser to refuse the changed file');
    await sleep(300);
    assert.equal(await ui.sl(() => typeof window.katex), 'undefined', 'the changed file did not run');
    assert.deepEqual(await prose(p => [[...p.querySelectorAll('code.math-src')].map(c => c.textContent), p.querySelectorAll('.math').length]), [['$x^2$'], 0]);
  } finally { changed = null; await ui.reload(); }       // a failed load is not tried again for a minute
});

it('a hostile formula draws nothing that acts', async () => {
  const from = asked.length;
  const hostile = ['\\href{https://outside.example/?n=Ann}{click}', '\\url{https://outside.example/u}', '\\includegraphics[height=1em]{https://outside.example/p.png}',
    '\\htmlClass{is-open}{x}', '\\htmlId{input}{x}', '\\htmlStyle{position:fixed;inset:0}{x}', '\\htmlData{foo=bar}{x}', '\\rule{500em}{500em}', '\\def\\a{\\a\\a}\\a',
    '\\text{<script>alert(1)</script>}', '\\text{"><img src=x onerror=alert(1)>}', '\\text{<img src=x onerror=alert(1)>}'];
  await put('Hostile:\n\n' + hostile.map(f => `- $${f}$`).join('\n'));
  await page.waitForFunction(n => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math, code.math-src').length === n; }, hostile.length);
  const got = await prose((p, classes) => ({
    acts: [...p.querySelectorAll('a, img, iframe, object, embed, form, input, button, textarea, select, script, style, link')].map(x => x.outerHTML.slice(0, 80)),
    named: [...p.querySelectorAll('[id], [name]')].map(x => x.outerHTML.slice(0, 80)),
    styled: [...p.querySelectorAll('.math *')].flatMap(x => [...x.classList]).filter(c => classes.includes(c)),
    rule: (() => { const r = p.querySelector('.katex-rule'); return r && [r.getBoundingClientRect().width, parseFloat(getComputedStyle(r).fontSize)]; })(),
    bomb: [...p.querySelectorAll('code.math-src')].map(c => [c.textContent, c.title]),
    drawn: p.querySelectorAll('.math').length,
  }), PAGE_CLASSES);
  assert.deepEqual(got.acts, [], 'no link, picture, frame, control or script');
  assert.deepEqual(got.named, [], 'no element with an id or a name');
  assert.deepEqual(got.styled, [], 'no class that the page styles');
  assert.ok(got.rule && got.rule[0] <= 20 * got.rule[1] + 1, 'the rule is at most 20em wide: ' + JSON.stringify(got.rule));
  assert.deepEqual(got.bomb, [['$\\def\\a{\\a\\a}\\a$', 'Sleutel could not draw this formula; this is how it was written.']], 'the macro bomb is shown as written');
  assert.equal(got.drawn, hostile.length - 1);
  await sleep(500);
  assert.deepEqual(asked.slice(from).filter(u => /outside\.example/.test(u) || /^https?:\/\/[^/]*\/x$/.test(u)), [], 'nothing was asked of another site');
  assert.deepEqual(dialogs, [], 'no script ran');
  // \htmlId{input} made no element with the id of the message box.
  const before = app.model.requests.filter(r => r.stream).length, box = page.locator('#composer textarea');
  await box.fill('say: hello after the formulas'); await box.press('Enter');
  await until(() => app.model.requests.filter(r => r.stream).length > before, 'the message to be sent');
  await ui.reply(/hello after the formulas/);
  assert.equal(app.model.requests.filter(r => r.stream).length - before, 1, 'Enter sent the message once');
});

// KaTeX's maxExpand counts the expansions of a macro, not what each gives: a formula of 1,408 characters that defines a
// macro of 1,000 letters and uses it 200 times held the page up for half a minute, at each draw of its chat.
it('a formula that defines a macro is shown as written, at once', async () => {
  await put('KaTeX first: $x$.');
  await proseHas('.math .katex'); await katexIn();
  const body = 'x'.repeat(1000);
  const defines = ['\\def\\a{' + body + '}' + '\\a'.repeat(200), '\\gdef\\b{y}\\b', '\\edef\\c{y}\\c', '\\xdef\\d{y}\\d', '\\let\\e=y\\e', '\\futurelet\\f\\relax y',
    '\\global\\def\\h{y}\\h', '\\long\\def\\k#1{#1}\\k y', '\\newcommand{\\m}{y}\\m', '\\renewcommand{\\sin}{y}\\sin', '\\providecommand{\\p}{y}\\p'];
  // Commands whose names begin like those, which define nothing.
  const plain = '\\deg x \\longrightarrow \\leftarrow y \\newline z';
  const t0 = Date.now();
  await put('Defines:\n\n' + defines.map(f => `- $${f}$`).join('\n') + `\n\nAnd $${plain}$.`);
  const ms = Date.now() - t0;
  const got = await prose(p => ({ src: [...p.querySelectorAll('code.math-src')].map(c => [c.textContent, c.title]), drawn: [...p.querySelectorAll('.math')].map(m => m.dataset.math) }));
  assert.ok(ms < 5000, `the reply was drawn in ${ms} ms`);
  assert.deepEqual(got.src, defines.map(f => [`$${f}$`, 'Sleutel could not draw this formula; this is how it was written.']), 'each is shown as written');
  assert.deepEqual(got.drawn, [`$${plain}$`]);
});

// KaTeX makes some 100 to 150 times as much HTML as the TeX of a formula (a matrix of 35 by 35 is 8,600 characters of
// TeX and some 1 MB of HTML): a reply of 30 such matrices made 30 MB of HTML and 857,190 elements, which every draw of
// its chat made again (too large to keep). What the formulas of one text make is bounded; the rest show as written.
it('the formulas of one reply make at most some 3 MB of HTML, and the rest show as written', async () => {
  await put('KaTeX first: $x$.');
  await proseHas('.math .katex'); await katexIn();
  const matrix = k => '$$\\begin{matrix}' + Array.from({ length: 35 }, (_, r) => Array.from({ length: 35 }, (_, c) => `a_{${(r + c + k) % 9}}`).join('&')).join('\\\\') + '\\end{matrix}$$';
  const count = 8, sources = Array.from({ length: count }, (_, k) => matrix(k));
  await put(sources.map((m, k) => `Matrix ${k + 1}:\n\n${m}`).join('\n\n'));
  const look = () => prose(p => ({ html: p.innerHTML, made: [...p.querySelectorAll('.math')].reduce((s, m) => s + m.innerHTML.length, 0),
    order: [...p.querySelectorAll('.math, code.math-src')].map(x => x.matches('.math') ? 'drawn' : 'written'), sources: [...p.querySelectorAll('.math, code.math-src')].map(x => x.dataset.math || x.textContent),
    titles: [...p.querySelectorAll('code.math-src')].map(c => c.title) }));
  const got = await look();
  const drawn = got.order.filter(o => o === 'drawn').length;
  assert.ok(drawn >= 1 && drawn < count, `${drawn} of ${count} drawn`);
  assert.ok(got.made <= 3.2e6, `the drawn formulas are ${got.made} characters of HTML`);
  assert.deepEqual(got.order, [...Array(drawn).fill('drawn'), ...Array(count - drawn).fill('written')], 'the first ones are drawn, all after them shown as written');
  assert.deepEqual(got.sources, sources, 'each as it was written, in its place');
  assert.deepEqual(got.titles, Array(count - drawn).fill(''), 'as one past the 1,000th formula: no title');
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.equal((await look()).html, got.html, 'a redraw shows the same');
});

// An address that holds a $...$ pair kept it before formulas were drawn; a formula found in it took it away.
it('a link keeps an address that holds dollar signs', async () => {
  const got = await page.evaluate(async () => {
    const { mdToHtml } = await import('/app/ui/markdown.js');
    return ['[wiki](https://en.wikipedia.org/wiki/A_(b)_$x$)', '[ref][r2]\n\n[r2]: /local/$d$/x', '<mailto:a@$b$.com>', 'write to a@$e$.com', '[ok](https://x.example/$a$)'].map(t => {
      const d = document.createElement('div'); d.innerHTML = mdToHtml(t);
      return [...d.querySelectorAll('a')].map(a => a.getAttribute('href')).concat(d.querySelectorAll('.math, code.math-src').length);
    });
  });
  // As before formulas were drawn: the whole address, no link of the bare one, and no formula.
  assert.deepEqual(got, [['https://en.wikipedia.org/wiki/A_(b)_$x$', 0], ['/local/$d$/x', 0], ['mailto:a@$b$.com', 0], [0], ['https://x.example/$a$', 0]]);
});

it('a formula cannot paint or catch clicks outside its box', async () => {
  const words = 'These words stand on the line before the formula, where its text is moved to. '.repeat(3);
  await put(`${words}$a\\kern{-20em}\\text{OVER}$ and on.\n\n${words}\n\n$\\smash{\\raisebox{8em}{\\text{UP}}}$`);
  await page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math .katex').length === 2; });
  await page.locator('#thread .msg-assistant .prose').last().scrollIntoViewIfNeeded();
  const got = await prose(p => {
    const where = word => {
      const el = [...p.querySelectorAll('.math .katex-html span')].find(s => s.textContent === word && !s.children.length), r = el.getBoundingClientRect(), box = el.closest('.math').getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2, at = document.elementFromPoint(x, y);
      return { top: r.top, bottom: r.bottom, inside: x >= box.left && x <= box.right && y >= box.top && y <= box.bottom, seen: x > 0 && y > 0 && x < innerWidth && y < innerHeight,
        hit: at ? at.closest('.math') ? 'formula' : at.tagName : null, para: el.closest('p') };
    };
    const over = where('OVER'), up = where('UP'), before = up.para.previousElementSibling.getBoundingClientRect();
    return { over: [over.inside, over.seen, over.hit], up: [up.inside, up.bottom <= before.top || up.top >= before.bottom] };
  });
  // Moved sideways onto the words before it: cut off, so that those words are what is there.
  assert.deepEqual(got.over, [false, true, 'P'], 'OVER is drawn outside its box, on the screen, and the words are what is at its place');
  // Raised: the box takes the room, so that the paragraph before it is not covered.
  assert.deepEqual(got.up, [true, true], 'UP is within the box of its formula, clear of the paragraph before it');
});

it('a placeholder never shows and never ends up in an address', async () => {
  await put('Raw: <span title="t $a$">titled</span> and <img alt="alt $b$" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="> and <a href="/rel/$c$/x">link $d$</a>.\n\n'
    + '<code class="language-$a is-open b$">classed</code> and <code>$e$</code>\n\n    indented $f$\n\n<!-- $g$ -->\n\n<template>$h$</template>\n\nEnd $i$.');
  await proseHas('.math');
  const got = await prose((p, classes) => ({
    html: (p.innerHTML.match(/M[a-z]{12}\d+Z/g) || []),
    title: p.querySelector('span[title]') && p.querySelector('span[title]').title,
    alt: p.querySelector('img') && p.querySelector('img').alt,
    link: [...p.querySelectorAll('a')].map(a => [a.firstChild.textContent, !!a.querySelector('.math'), a.hasAttribute('href')]),
    classed: [...p.querySelectorAll('code')].filter(c => c.textContent === 'classed').map(c => c.hasAttribute('class')),
    // The box the page draws around a block of code (div.code and its row of buttons) is the page's own.
    styled: [...p.querySelectorAll('[class]')].filter(x => !x.matches('.code') && !x.closest('.code-head')).flatMap(x => [...x.classList]).filter(c => classes.includes(c) && c !== 'math' && c !== 'is-display'),
    codes: [...p.querySelectorAll('code:not(.math-src)')].map(c => c.textContent.trim()),
    template: p.querySelector('template') ? p.querySelector('template').innerHTML : null,
    drawn: [...p.querySelectorAll('.math')].map(m => m.dataset.math),
  }), PAGE_CLASSES);
  assert.deepEqual(got.html, [], 'no placeholder is left');
  assert.equal(got.title, 't $a$'); assert.equal(got.alt, 'alt $b$');
  assert.deepEqual(got.link, [['link ', true, false]], 'the link keeps its text and its formula, and loses its address');
  assert.deepEqual(got.classed, [false], 'that code has no class');
  assert.deepEqual(got.styled, [], 'no class that the page styles');
  assert.deepEqual(got.codes, ['classed', '$e$', 'indented $f$']);
  assert.ok(got.template === null || got.template === '$h$', 'a template holds the formula as written: ' + got.template);
  assert.deepEqual(got.drawn, ['$d$', '$i$']);
});

it('a formula that came before KaTeX is drawn once KaTeX is in, without a new message', async () => {
  await ui.reload();
  const release = holdKatex();
  try {
    await put('Waiting: $\\sqrt{2}$.');
    await proseHas('code.math-src');
    await sleep(1500);                    // the echo of the save from the server is in
    assert.equal(await prose(p => { p.__before = true; return p.querySelectorAll('.math').length; }), 0);
  } finally { release(); }
  await proseHas('.math .katex');
  assert.deepEqual(await prose(p => [p.__before === true, p.querySelectorAll('code.math-src').length, p.querySelector('.math').dataset.math]), [true, 0, '$\\sqrt{2}$'],
    'the same reply was drawn again, now with the formula');
});

it('a reply drawn again when KaTeX comes keeps the focus where it was', async () => {
  await ui.reload();
  const release = holdKatex();
  try {
    await put('See [the page](https://example.com/p) for $x^2$ and more.');
    await proseHas('code.math-src');
    await sleep(1500);
    await page.locator('#thread .msg-assistant .prose a').last().focus();
    await ui.sl(() => { document.activeElement.__mine = true; });
  } finally { release(); }
  await katexIn(); await sleep(500);
  assert.deepEqual(await ui.sl(() => [document.activeElement.__mine === true, document.activeElement.textContent]), [true, 'the page'], 'the link keeps the focus');
  assert.deepEqual(await prose(p => [p.querySelectorAll('.math').length, p.querySelectorAll('code.math-src').length]), [0, 1], 'and the formula waits');
  await page.keyboard.press('Tab');
  await proseHas('.math .katex');
  assert.equal(await prose(p => p.contains(document.activeElement)), false, 'the focus is where Tab put it');
  assert.equal(await prose(p => p.querySelectorAll('code.math-src').length), 0);
});

it('a redraw draws no formula again', async () => {
  await katexIn();
  await put('Redrawn: $e^{i\\pi} + 1 = 0$ and\n\n$$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$$\n\n```js\nconst a = 1;\n```');
  await page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math .katex').length === 2; });
  await sleep(1500);
  const shown = await prose(p => p.innerHTML);
  const counts = await ui.sl(async () => {
    const { renderThread } = await import('/app/ui/thread.js'), c = { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0, renderToString: 0 }, undo = [];
    const count = (lib, name) => { const f = lib[name]; lib[name] = function (...a) { c[name]++; return f.apply(this, a); }; undo.push(() => { lib[name] = f; }); };
    count(marked, 'parse'); count(DOMPurify, 'sanitize'); count(hljs, 'highlight'); count(hljs, 'highlightAuto'); count(window.katex, 'renderToString');
    try { renderThread(); } finally { undo.forEach(u => u()); }     // drawn whole: renderAll keeps a message that did not change
    return c;
  });
  assert.deepEqual(counts, { parse: 0, sanitize: 0, highlight: 0, highlightAuto: 0, renderToString: 0 });
  assert.equal(await prose(p => p.innerHTML), shown, 'the redraw shows the same');
});

it('Copy reply gives the formula as written, and Download reply > Web page shows its source', async () => {
  const text = 'Copied: $\\frac{a}{b}$ and\n\n\\[ x = \\{1, 2\\} \\]';
  await put(text);
  await proseHas('.math .katex');
  // Changed on purpose by IMPROVE5 (note 23): Copy reply puts text/plain and text/html on the clipboard at once
  // (navigator.clipboard.write); what is kept here is its text/plain, the reply as written, as before.
  await page.evaluate(() => { window.__copied = []; navigator.clipboard.writeText = t => { window.__copied.push(t); return Promise.resolve(); }; navigator.clipboard.write = async items => { for (const i of items) window.__copied.push(await (await i.getType('text/plain')).text()); }; });
  await page.locator('#thread .msg-assistant').last().getByRole('button', { name: 'Copy reply' }).click();
  await page.waitForFunction(() => window.__copied.length > 0);
  assert.deepEqual(await page.evaluate(() => window.__copied), [text]);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), (async () => {
    await page.locator('#thread .msg-assistant .msg-actions button', { hasText: 'Download reply' }).last().click();
    await page.locator('.menu button').filter({ hasText: 'Web page' }).first().click();
  })()]);
  const html = fs.readFileSync(await dl.path(), 'utf8');
  assert.deepEqual([...html.matchAll(/<code class="([^"]*)">([^<]*)<\/code>/g)].map(m => [m[1], m[2]]), [['math-src', '$\\frac{a}{b}$'], ['math-src is-display', '\\[ x = \\{1, 2\\} \\]']]);
  assert.doesNotMatch(html, /katex|cdnjs|M[a-z]{12}\d+Z/i, 'the file needs nothing from elsewhere');
});

it('on a phone a display formula scrolls sideways and the page does not', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  try {
    await put('Long:\n\n$$' + Array.from({ length: 40 }, (_, i) => `x_{${i + 1}}`).join(' + ') + ' = y$$\n\nAnd $a+b$ inline.');
    await page.waitForFunction(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && p.querySelectorAll('.math .katex').length === 2; });
    await sleep(300);
    const got = await prose(p => { const d = p.querySelector('.math.is-display'), s = document.getElementById('scroll');
      return { scrolls: d.scrollWidth > d.clientWidth, overflowX: getComputedStyle(d).overflowX, page: document.documentElement.scrollWidth, thread: s.scrollWidth - s.clientWidth }; });
    assert.equal(got.scrolls, true, 'the formula is wider than its box'); assert.equal(got.overflowX, 'auto');
    assert.ok(got.page <= 390, 'the page is no wider than the screen: ' + got.page);
    assert.equal(got.thread, 0, 'the conversation does not scroll sideways');
  } finally { await page.setViewportSize({ width: 1280, height: 900 }); }
});

it('a screen reader gets the formula as MathML', async () => {
  await put('Read: $\\sqrt{x}$.');
  await proseHas('.math .katex');
  const got = await prose(p => { const m = p.querySelector('.math'); return [!!m.querySelector('.katex-mathml math'), m.querySelector('.katex-html').getAttribute('aria-hidden')]; });
  assert.deepEqual(got, [true, 'true']);
  const ax = await page.locator('#thread .msg-assistant .prose').last().ariaSnapshot();
  assert.match(ax, /- math\b/, 'a math node is read: ' + ax);
});

it('a private chat keeps no formula, and a delete and a lock leave none', { timeout: 180000 }, async () => {
  // A private chat's reply that showed its source before KaTeX was in is not drawn again when KaTeX comes (nothing of
  // its words is held), only at its next draw.
  await ui.reload();
  const release = holdKatex();
  try {
    await put('Private: $\\sqrt{3}$.', { private: true });
    await proseHas('code.math-src');
    await prose(p => { p.__before = true; });
  } finally { release(); }
  await katexIn(); await sleep(800);
  assert.deepEqual(await prose(p => [p.__before === true, p.querySelectorAll('.math').length, p.querySelectorAll('code.math-src').length]), [true, 0, 1], 'not drawn when KaTeX came');
  await ui.sl(() => window.__sl.renderAll());
  assert.deepEqual(await prose(p => [p.querySelectorAll('.math').length, p.querySelectorAll('code.math-src').length]), [1, 0], 'drawn at the next draw');
  await ui.sl(() => window.__sl.newChat());

  // From now on, how often KaTeX is asked to draw a formula that holds mark.
  const countDraws = mark => ui.sl(mark => {
    if (!window.__drawnTex) {
      const seen = window.__drawnTex = {}, f = window.katex.renderToString;
      window.katex.renderToString = function (tex, ...rest) { for (const k of Object.keys(seen)) if (String(tex).includes(k)) seen[k]++; return f.call(this, tex, ...rest); };
    }
    window.__drawnTex[mark] = 0;
  }, mark);
  const draws = mark => ui.sl(mark => window.__drawnTex[mark], mark);
  const opened = id => ui.sl(id => window.__sl.openChat(id), id);
  const remove = async id => {
    await ui.sl(async id => { const { deleteEntry } = await import('/app/ui/chat-menu.js'); deleteEntry(window.__sl.chats.find(c => c.id === id)).run(); }, id);
    // Since UX-FEATURES a chat goes at once, with Undo in the toast in place of the question; Close makes the delete,
    // which is when what was drawn of the chat is forgotten.
    await page.waitForSelector('#toast.is-on .toast-undo'); await page.click('#toast .toast-x');
    await page.waitForFunction(id => !window.__sl.chats.some(c => c.id === id), id);
  };

  // A delete.
  const del = 'Kept until it is deleted: $\\mathrm{MARKDEL}^2$.';
  await countDraws('MARKDEL');
  const a = await put(del); await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.equal(await draws('MARKDEL'), 1, 'drawn twice, KaTeX asked once');
  await remove(a);
  await opened(await put(del));
  assert.equal(await draws('MARKDEL'), 2, 'the same formula drawn after the delete is made anew');

  // A private chat: nothing of it is kept, also once it is left.
  const priv = 'Private words: $\\mathrm{MARKPRIV}_1$.';
  await countDraws('MARKPRIV');
  await put(priv, { private: true });
  assert.equal(await draws('MARKPRIV'), 1, 'opened');
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await draws('MARKPRIV'), 2, 'drawn again, the private chat is made anew: nothing of it was kept');
  const gone = await ui.sl(() => window.__sl.current().id);
  await ui.sl(() => window.__sl.newChat());
  await page.waitForFunction(id => !window.__sl.chats.some(c => c.id === id), gone);
  const plain = await put(priv);
  assert.equal(await draws('MARKPRIV'), 3, 'nothing of the private chat was kept once it was left');
  await ui.sl(() => window.__sl.renderAll());
  assert.equal(await draws('MARKPRIV'), 3, 'an ordinary chat is kept');
  await remove(plain);

  // A lock: encryption on and Lock now, as a person does it in Settings › Security; then the passphrase is given.
  const PASS = 'zq-math formulas passphrase';
  await countDraws('MARKLOCK');
  const id = await put('Kept until Sleutel locks: $\\mathrm{MARKLOCK}$.');
  assert.equal(await draws('MARKLOCK'), 1);
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await page.locator('#lockRow button', { hasText: 'Lock now' }).click();
  await page.waitForFunction(() => document.getElementById('unlock').open, null, { timeout: 20000 });
  await page.fill('#ulPass', PASS); await page.click('#ulGo');
  await page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 20000 });
  await ui.sl(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await opened(id);
  await proseHas('.math .katex');
  assert.equal(await draws('MARKLOCK'), 2, 'drawn after the lock, the formula is made anew');
});

// A reply is drawn anew with each piece of it that comes (chat/send.js), and a formula whose end has not come yet
// would be read by Markdown in the meantime: \( is an escape, and $$\int_0^ shows as text that becomes a formula a
// moment later.
it('while a reply is written, a half formula shows its source and is drawn once it is closed', async () => {
  await put('KaTeX first: $x$.');
  await proseHas('.math .katex'); await katexIn();
  const shown = await page.evaluate(async () => {
    const { renderProse } = await import('/app/ui/markdown.js');
    const show = (text, final) => {
      const d = document.createElement('div'); renderProse(d, text, final);
      const rest = d.cloneNode(true); rest.querySelectorAll('.math, code.math-src').forEach(x => x.remove());
      return { src: [...d.querySelectorAll('code.math-src')].map(c => [c.className, c.textContent]), math: [...d.querySelectorAll('.math')].map(m => [m.className, m.dataset.math]),
        codes: d.querySelectorAll('code').length, rest: rest.textContent.trim(), text: d.textContent.trim() };
    };
    return { half: show('so $$\\int_0^', false), closed: show('so $$\\int_0^1 x\\,dx$$ done', false), paren: show('see \\(a', false), bracket: show('so \\[ a +', false),
      money: show('price $5 and', false), single: show('so $x^', false), blank: show('so $$a\n\nb', false), final: show('so $$\\int_0^', true),
      code: show('run `echo $$', false), doc: show('```docx\nThe area $$\\int_0^', false) };
  });
  assert.deepEqual([shown.half.src, shown.half.math, shown.half.rest], [[['math-src is-display', '$$\\int_0^']], [], 'so'], 'the half formula as written, and nothing else of it');
  assert.deepEqual([shown.closed.src, shown.closed.math, shown.closed.rest], [[], [['math is-display', '$$\\int_0^1 x\\,dx$$']], 'so  done'], 'closed, it is drawn');
  assert.deepEqual([shown.paren.src, shown.paren.rest], [[['math-src', '\\(a']], 'see'], 'an inline formula opened with \\( as written');
  assert.deepEqual([shown.bracket.src, shown.bracket.rest], [[['math-src is-display', '\\[ a +']], 'so'], '\\[ as written');
  assert.deepEqual([shown.money.codes, shown.money.math, shown.money.text], [0, [], 'price $5 and'], 'a single $ is more often money: text');
  assert.deepEqual([shown.single.codes, shown.single.math, shown.single.text], [0, [], 'so $x^'], 'a single $ waits as text');
  assert.deepEqual([shown.blank.codes, shown.blank.math], [0, []], 'after a blank line no end can make it a formula');
  assert.match(shown.blank.text, /^so \$\$a\s+b$/);
  assert.deepEqual([shown.final.codes, shown.final.math, shown.final.text], [0, [], 'so $$\\int_0^'], 'a finished reply shows it as text');
  assert.deepEqual([shown.code.codes, shown.code.text], [0, 'run `echo $$'], 'a code span that is being written is no formula');
  assert.deepEqual(shown.doc.src, [['math-src is-display', '$$\\int_0^']], 'in a document that is being written too');

  // Through the pretend model, a few words at a time: the reply is looked at on every frame while it is written.
  const before = await page.locator('#thread .msg-assistant').count();
  await page.evaluate(before => {
    const seen = window.__seen = [];
    const look = () => {
      const all = document.querySelectorAll('#thread .msg-assistant'), p = all.length > before && all[all.length - 1].querySelector('.prose');
      if (p) {
        const rest = p.cloneNode(true); rest.querySelectorAll('.math, code.math-src').forEach(x => x.remove());
        const s = JSON.stringify([rest.textContent, p.querySelectorAll('.math').length, [...p.querySelectorAll('code.math-src')].map(c => c.textContent)]);
        if (seen[seen.length - 1] !== s) seen.push(s);
      }
      if (!window.__seenEnd) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, before);
  await ui.say('slow: The integral $$\\int_0^1 x\\,dx$$ is one half.');
  await ui.reply(/one half/);
  await sleep(300);
  const seen = (await page.evaluate(() => { window.__seenEnd = true; return window.__seen; })).map(s => JSON.parse(s));
  assert.ok(seen.length >= 3, 'the reply was seen while it was written: ' + JSON.stringify(seen));
  assert.deepEqual(seen.filter(([rest]) => /[\\$^_]|dx/.test(rest)), [], 'no TeX outside a formula or its source at any time');
  assert.ok(seen.some(([, , src]) => src.length === 1 && /^\$\$\\int_0\^1\s*$/.test(src[0])), 'the half formula was shown as written: ' + JSON.stringify(seen));
  assert.deepEqual(seen[seen.length - 1].slice(1), [1, []], 'the finished reply has the formula drawn');
  assert.deepEqual(await prose(p => [p.querySelectorAll('.math.is-display').length, p.querySelectorAll('code.math-src').length, p.querySelector('.math').dataset.math]), [1, 0, '$$\\int_0^1 x\\,dx$$']);
});

// A formula drawn by KaTeX holds its TeX twice more (as KaTeX's HTML and as MathML), which the browser would copy as
// a jumble. What the test hears is what the page put in the copy: its listener comes after the page's.
it('copying a selection gives each formula as it was written', async () => {
  await katexIn();
  await page.evaluate(() => {
    window.__copies = [];
    document.addEventListener('copy', e => { window.__copies.push({ plain: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), prevented: e.defaultPrevented }); });
  });
  // Selects a part of the last reply (one of the ways below) and copies it with Control+C, as a person does.
  const copy = async how => {
    await page.evaluate(how => {
      window.__copies.length = 0;
      const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(), q = p.querySelector('p'), r = document.createRange();
      const leaves = [...p.querySelectorAll('.math .katex-html *')].filter(x => !x.children.length && x.textContent);
      if (how === 'paragraph') { r.setStart(q, 0); r.setEnd(q, q.childNodes.length); }
      else if (how === 'into the formula') { r.setStart(q.firstChild, 4); r.setEnd(leaves.find(x => x.textContent === 'r').firstChild, 1); }
      else if (how === 'inside the formula') { r.setStart(leaves[0].firstChild, 0); r.setEnd(leaves[leaves.length - 1].firstChild, 1); }
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }, how);
    await page.keyboard.press('Control+C');
    await until(() => page.evaluate(() => window.__copies.length), 'the copy event');
    return page.evaluate(() => window.__copies[0]);
  };
  await put('The area is $\\pi r^2$ here.');
  await proseHas('.math .katex');
  await page.evaluate(() => { document.activeElement.blur(); });
  const whole = await copy('paragraph');
  assert.deepEqual([whole.plain, whole.prevented], ['The area is $\\pi r^2$ here.', true], 'the paragraph, with the formula as written');
  assert.match(whole.html, /^[^<]*The area is \$\\pi r\^2\$ here\.[^<]*$/, 'the HTML holds the formula as written: ' + whole.html);
  // A selection that ends inside the formula takes all of it.
  const half = await copy('into the formula');
  assert.deepEqual([half.plain, half.prevented], ['area is $\\pi r^2$', true]);
  const inside = await copy('inside the formula');
  assert.deepEqual([inside.plain, inside.prevented], ['$\\pi r^2$', true], 'a part of the formula copies the whole formula');
  assert.doesNotMatch(inside.html, /katex|<math|annotation/, 'nothing of what KaTeX made');

  // A copy that touches no formula is the browser's own.
  await put('No formula, only words.');
  await until(() => prose(p => /only words/.test(p.textContent)), 'the reply');
  const plain = await copy('paragraph');
  assert.deepEqual([plain.plain, plain.prevented], ['', false], 'left to the browser');
  // A copy in the message box, while a formula is on the page, too.
  await put('Again $\\pi r^2$ here.');
  await proseHas('.math .katex');
  await page.fill('#input', 'words in the box');
  await page.focus('#input'); await page.evaluate(() => { window.__copies.length = 0; document.getElementById('input').select(); });
  await page.keyboard.press('Control+C');
  await until(() => page.evaluate(() => window.__copies.length), 'the copy event');
  assert.deepEqual(await page.evaluate(() => [window.__copies[0].plain, window.__copies[0].prevented]), ['', false], 'the message box copies its own text');
  await page.fill('#input', '');
});

// Found by a checker: a reply stopped halfway through a $$, \[ or \( formula went through Markdown once it was drawn
// as finished, which ate its backslashes (\, became , and \{ became {), though it had shown right while it was
// written. A reply cut off by an error, by the length limit or by a page that closed did the same.
it('a reply cut off halfway through a formula shows the formula as written so far, as it did while it was written', async () => {
  const HALF = 'The area under the curve is $$\\int_0^1 x\\,dx + \\{a\\} \\\\ b_1 * c_2 * d';
  const sources = () => prose(p => [...p.querySelectorAll('code.math-src')].map(c => c.textContent));
  await katexIn();
  await page.click('#newChat');
  await ui.say('slow: ' + HALF + '$$ which is one half, and then we go on with more words to read.');
  await until(() => page.evaluate(() => { const p = [...document.querySelectorAll('#thread .msg-assistant .prose')].pop(); return p && /\\\{a/.test(p.innerText); }), 'the half formula', 30000);
  await page.click('#send[aria-label="Stop reply"]');
  await ui.reply();
  const stopped = await sources();
  assert.equal(stopped.length, 1, 'the half formula in a code span: ' + JSON.stringify(stopped));
  assert.match(stopped[0], /^\$\$\\int_0\^1 x\\,dx \+ \\\{a\\\}/);
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.deepEqual(await sources(), stopped, 'and so it stays when the chat is drawn again');
  // Replies cut off in other ways, as they are stored.
  for (const cut of [{ error: 'The connection to Anthropic dropped while the reply was being written.' }, { stopReason: 'max_tokens' }, { stopReason: 'refusal' }, { unfinished: true }]) {
    await ui.sl(([id, text, cut]) => {
      const sl = window.__sl, at = Date.now();
      sl.chats.push({ id, title: 'Cut ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] },
        { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', ...cut }] });
      sl.saveChats(); sl.openChat(id);
    }, ['mc' + (++n) + Date.now().toString(36), HALF, cut]);
    assert.deepEqual(await sources(), [HALF.slice(HALF.indexOf('$$'))], JSON.stringify(cut));
  }
  // A reply that ended as it should keeps the rule of a finished text: a $$ without its end is text.
  await put(HALF);
  assert.deepEqual(await sources(), []);
});

// Found by a checker: a cut-off reply was read as one still being written, also by the two rules that wait for more: a
// $ that ended it closed nothing, and nothing after a lone backtick in its prose was a formula. No more of it comes,
// so those formulas went through Markdown, which ate their backslashes: 'The set is $\{x\}$' showed 'The set is ${x}$'.
it('a cut-off reply draws a formula that ends it, and formulas after a lone backtick, as a finished one does', async () => {
  const drawn = () => prose(p => ({ formulas: [...p.querySelectorAll('.math .katex')].map(k => k.closest('.math').dataset.math),
    sources: [...p.querySelectorAll('code.math-src')].map(c => c.textContent), braces: /\$\{x\}\$/.test(p.innerText) }));
  for (const [text, formulas] of [['The set is $\\{x\\}$', ['$\\{x\\}$']], ['Press the ` key, then $\\{x\\}$ and $\\|v\\|$ more.', ['$\\{x\\}$', '$\\|v\\|$']]]) {
    const want = { formulas, sources: [], braces: false };
    await put(text);
    // The first formula of the page asks for KaTeX, and the reply is drawn again once it is in.
    await until(async () => (await drawn()).formulas.length === formulas.length, 'the finished reply drawn', 20000);
    assert.deepEqual(await drawn(), want, 'finished: ' + text);
    for (const cut of [{ stopped: true }, { error: 'The connection to Anthropic dropped while the reply was being written.' }, { stopReason: 'max_tokens' }, { stopReason: 'refusal' }, { unfinished: true }]) {
      await ui.sl(([id, text, cut]) => {
        const sl = window.__sl, at = Date.now();
        sl.chats.push({ id, title: 'Cut ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] },
          { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', ...cut }] });
        sl.saveChats(); sl.openChat(id);
      }, ['mc' + (++n) + Date.now().toString(36), text, cut]);
      assert.deepEqual(await drawn(), want, JSON.stringify(cut) + ': ' + text);
    }
  }
});

// Found by a checker: a reply cut off right after a code span that runs to its end (stopped inside `...`, or after a
// lone backtick in its prose) showed an unclosed $$, \( or \[ after the backtick as a code span of source: 'Run `ps -o
// pid= -p $$ | xargs echo' stopped showed '$$ | xargs echo' on a line of its own. While it was written nothing after
// that backtick was a formula, and a finished reply shows text there too, so a cut-off one does as well.
it('a cut-off reply that ends in a code span shows what follows its backtick as text, as a finished one does', async () => {
  const shown = () => prose(p => ({ sources: [...p.querySelectorAll('code.math-src')].map(c => c.textContent), text: p.innerText }));
  // [the text, what a finished reply shows of it: Markdown's, as while it was written]
  for (const [text, words] of [['Run `ps -o pid= -p $$ | xargs echo', 'Run `ps -o pid= -p $$ | xargs echo'], ['Press the ` key, then \\[a + b', 'Press the ` key, then [a + b']]) {
    await put(text);
    const finished = await shown();
    assert.deepEqual(finished, { sources: [], text: words }, 'finished: ' + text);
    for (const cut of [{ stopped: true }, { stopReason: 'max_tokens' }, { unfinished: true }]) {
      await ui.sl(([id, text, cut]) => {
        const sl = window.__sl, at = Date.now();
        sl.chats.push({ id, title: 'Cut ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] },
          { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5', ...cut }] });
        sl.saveChats(); sl.openChat(id);
      }, ['mc' + (++n) + Date.now().toString(36), text, cut]);
      assert.deepEqual(await shown(), finished, JSON.stringify(cut) + ': ' + text);
    }
  }
});

// Found by a checker: KaTeX draws a command it may not run (\href, \url, \includegraphics, \html...) as its source in
// red, #cc0000, which is 2.95:1 against a reply on the dark theme: too faint to read. It has the page's own colour of
// an error now, which reads on both themes.
it('the source of a command KaTeX may not run reads on both themes', async () => {
  await put('A link: $\\href{https://outside.example/}{x}$ and $\\url{https://outside.example/u}$.');
  await proseHas('.math .katex');
  const was = await page.evaluate(() => document.documentElement.dataset.theme);
  const ratios = {};
  try {
    for (const theme of ['dark', 'light']) {
      ratios[theme] = await prose((p, theme) => {
        document.documentElement.dataset.theme = theme;
        const rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number);
        const lum = c => { const [r, g, b] = c.map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const bg = e => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/^rgba\(.*,\s*0\)$|^transparent$/.test(c)) return rgb(c); } return [255, 255, 255]; };
        const red = [...p.querySelectorAll('.math .katex-html *')].filter(x => x.style.color && x.textContent.trim());
        return red.map(x => { const a = lum(rgb(getComputedStyle(x).color)), b = lum(bg(x)); return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 100) / 100; });
      }, theme);
    }
  } finally { await page.evaluate(was => { if (was) document.documentElement.dataset.theme = was; else delete document.documentElement.dataset.theme; }, was); }
  for (const theme of ['dark', 'light']) {
    assert.ok(ratios[theme].length >= 2, `the source of both commands is coloured on the ${theme} theme: ${JSON.stringify(ratios)}`);
    assert.ok(ratios[theme].every(r => r >= 4.5), `at least 4.5:1 on the ${theme} theme: ${JSON.stringify(ratios)}`);
  }
});

// A guard, as test/ui/page-policy.test.js holds the page to its policy.
it('a reply with formulas makes no page policy violation, and the page logged no errors', async () => {
  assert.deepEqual(await page.evaluate(() => window.__policyViolations || []), []);
  assert.deepEqual(ui.errors.filter(e => /Content Security Policy|Refused to/.test(e)), []);
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e) && !refusedLine(KATEX_JS).test(e)), []);
});
