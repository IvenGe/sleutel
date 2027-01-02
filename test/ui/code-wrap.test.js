'use strict';
// Wrap lines in code blocks (IMPROVE5 note 24, the idea ideas-6 of the review of 1b71d6a, whose probe PROBE-D found a
// one-line docker command on a phone with 1,021 px of it out of sight and nothing in the head of the block to wrap it).
// Every code block has Wrap lines in its head, after Download: pressed, the long lines of every code block of the page
// wrap (html[data-code-wrap="on"]) and every Wrap lines button shows aria-pressed true; the choice is kept in this
// browser only (LSK('codeWrap')), never in a synced setting, and holds after a reload. Copy and Download still give
// the code exactly. At 320 px the head of a block keeps its buttons on one line.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/code-wrap.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

const FENCE = '```';
const LINE = 'docker run --rm -it -v "$PWD":/work -w /work -e HOME=/tmp -e LANG=C.UTF-8 --network none debian:stable bash -lc "apt-get update && apt-get install -y build-essential"';
const PY = 'print("a rather long line of Python that goes on and on, well past the width of a phone held upright, and then some more")';
const REPLY = `Run this:\n\n${FENCE}bash\n${LINE}\n${FENCE}\n\nAnd this:\n\n${FENCE}python\n${PY}\n${FENCE}`;
const PHONE = { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] } };

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

// Each code block of the last reply: how much of its longest line is out of sight, and its Wrap lines button.
const blocks = p => p.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code')].filter(c => !c.classList.contains('doc-card')).map(c => {
  const pre = c.querySelector('pre'), b = c.querySelector(':scope > .code-head button.code-wrap');
  return { hidden: pre.scrollWidth - pre.clientWidth, wrap: b ? { pressed: b.getAttribute('aria-pressed'), name: b.textContent.trim(), title: b.title } : null,
    tools: [...c.querySelectorAll(':scope > .code-head .code-tools button')].map(x => x.textContent.trim()) };
}));
const attr = p => p.evaluate(() => document.documentElement.getAttribute('data-code-wrap'));
async function chat(u) {
  await u.use('anthropic', 'claude-sonnet-5');
  await u.page.evaluate(() => window.__sl.newChat());
  await u.say('say: ' + REPLY);
  await u.reply(/And this/);
  await u.page.waitForSelector('#thread .msg-assistant:last-child .code-head button');
}

test('Wrap lines in the head of a code block wraps the long lines of every block on this device, and stays after a reload', async () => {
  const ui = await open(app, PHONE), { page } = ui;
  try {
    await chat(ui);
    let got = await blocks(page);
    assert.equal(got.length, 2);
    assert.ok(got.every(b => b.hidden > 100), 'unwrapped, the long lines are out of sight: ' + JSON.stringify(got));
    assert.deepEqual(got.map(b => b.wrap), [1, 2].map(() => ({ pressed: 'false', name: 'Wrap lines', title: 'Wrap long lines in the code blocks on this device' })), 'every block has Wrap lines, not pressed');
    assert.deepEqual(got[0].tools.slice(0, 3), ['Copy', 'Download', 'Wrap lines'], 'after Download');
    assert.equal(await attr(page), null);

    await page.locator('#thread .msg-assistant:last-child .code').first().getByRole('button', { name: 'Wrap lines' }).tap();
    await page.waitForFunction(() => document.documentElement.getAttribute('data-code-wrap') === 'on');
    got = await blocks(page);
    assert.deepEqual(got.map(b => b.wrap.pressed), ['true', 'true'], 'every Wrap lines button is pressed');
    assert.ok(got.every(b => b.hidden <= 1), 'every block wraps: ' + JSON.stringify(got));
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#thread .code pre')).whiteSpace), 'pre-wrap');

    // Kept in this browser only: in localStorage, in no setting that syncs.
    const kept = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => /codeWrap$/.test(k));
      return { keys, value: keys.map(k => localStorage.getItem(k)), synced: JSON.stringify(window.__sl.S).match(/codeWrap|code-wrap|wrapLines/gi) };
    });
    assert.equal(kept.keys.length, 1); assert.deepEqual(kept.value, ['on']); assert.equal(kept.synced, null, 'no synced setting holds it');

    // Copy gives the command exactly, on one line.
    await page.evaluate(() => navigator.clipboard.writeText('-'));
    await page.locator('#thread .msg-assistant:last-child .code').first().getByRole('button', { name: 'Copy', exact: true }).tap();
    await sleep(300);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), LINE);

    // A block drawn later, or drawn anew, shows the same.
    await ui.say('say: One more:\n\n' + FENCE + 'sh\n' + LINE + '\n' + FENCE);
    await ui.reply(/One more/);
    got = await blocks(page);
    assert.deepEqual(got.map(b => [b.wrap.pressed, b.hidden <= 1]), [['true', true]]);
    // Drawn whole again (renderAll keeps a message that did not change, so the thread is drawn from scratch here).
    await page.evaluate(async () => (await import('/app/ui/thread.js')).renderThread());
    assert.deepEqual((await blocks(page)).map(b => b.wrap.pressed), ['true']);

    // After a reload the blocks still wrap, and the buttons say so.
    const id = await page.evaluate(() => window.__sl.app.currentId);
    await ui.reload();
    assert.equal(await attr(page), 'on');
    await page.evaluate(id => window.__sl.openChat(id), id);
    await page.waitForSelector('#thread .msg-assistant:last-child .code-head button');
    got = await blocks(page);
    assert.deepEqual(got.map(b => [b.wrap.pressed, b.hidden <= 1]), [['true', true]]);

    // Pressed again, the lines do not wrap any more, on every block.
    await page.locator('#thread .msg-assistant:last-child .code').first().getByRole('button', { name: 'Wrap lines' }).tap();
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-code-wrap'));
    got = await blocks(page);
    assert.deepEqual(got.map(b => [b.wrap.pressed, b.hidden > 100]), [['false', true]]);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /codeWrap$/.test(k)).map(k => localStorage.getItem(k))), ['off']);
    assert.deepEqual(ui.errors.filter(e => /PAGE ERROR/.test(e)), []);
  } finally { await ui.close(); }
});

test('at 320 px the head of a code block keeps its buttons on one line, and on a computer the lines do not wrap by default', async () => {
  const ui = await open(app, { viewport: { width: 320, height: 568 }, context: { isMobile: true, hasTouch: true } }), { page } = ui;
  try {
    await chat(ui);
    const heads = await page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head')].map(h => {
      const parts = [h.querySelector('.code-name'), ...h.querySelectorAll('.code-tools button')].map(x => x.getBoundingClientRect());
      const box = h.getBoundingClientRect();
      // On one line: every part of the head overlaps every other one from top to bottom (a part on a line of its own
      // starts below the bottom of the others).
      return { oneLine: Math.max(...parts.map(r => r.top)) < Math.min(...parts.map(r => r.bottom)), inside: parts.every(r => r.right <= box.right + 0.5 && r.left >= box.left - 0.5), buttons: parts.length - 1 };
    }));
    assert.deepEqual(heads, [{ oneLine: true, inside: true, buttons: 4 }, { oneLine: true, inside: true, buttons: 5 }], 'one line each: ' + JSON.stringify(heads));
    // The words of the head buttons are hidden where those of Copy and Download are: the icon shows, the name is kept.
    const wrap = await page.evaluate(() => { const b = document.querySelector('#thread .msg-assistant:last-child .code-wrap'), s = b.querySelector('span');
      return { shown: s.getBoundingClientRect().width > 2, name: b.textContent.trim(), height: Math.round(b.getBoundingClientRect().height) }; });
    assert.deepEqual(wrap, { shown: false, name: 'Wrap lines', height: 40 });
  } finally { await ui.close(); }
  const desk = await open(app, { viewport: { width: 1280, height: 800 } });
  try {
    await chat(desk);
    const got = await blocks(desk.page);
    assert.deepEqual(got.map(b => [b.wrap.pressed, b.hidden > 100]), [['false', true], ['false', true]], 'not wrapped by default: ' + JSON.stringify(got));
  } finally { await desk.close(); }
});
