'use strict';
// Wrap lines in code blocks (IMPROVE5 note 24, the idea ideas-6 of the review of 1b71d6a, whose probe PROBE-D found a
// one-line docker command on a phone with 1,021 px of it out of sight and nothing in the head of the block to wrap it).
// Every code block has Wrap lines in its head, after Download: pressed, the long lines of every code block of the page
// wrap (html[data-code-wrap="on"]) and every Wrap lines button shows aria-pressed true; the choice is kept in this
// browser only (LSK('codeWrap')), never in a synced setting, and holds after a reload. Copy and Download still give
// the code exactly. At 320 px the head of a block keeps its buttons on one line, also a block named after a file, and so
// does a named block on a phone of 390 px and in a conversation of 562 px; where the buttons leave a file's name too
// little room (in a list on a phone, in answers of other models side by side) they go on a row below it, and the name
// is never squeezed into a column of a letter or two. The button pressed stays where it was on the screen while the
// blocks above it get longer or shorter, also in an answer of another model, a box that scrolls of its own, where it
// stays in sight inside that box.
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
async function chat(u, reply = REPLY, end = /And this/) {
  await u.use('anthropic', 'claude-sonnet-5');
  await u.page.evaluate(() => window.__sl.newChat());
  await u.say('say: ' + reply);
  await u.reply(end);
  await u.page.waitForSelector('#thread .msg-assistant:last-child .code-head button');
}
// The heads of the code blocks of the last reply: the name, whether the name and the buttons stand on one line (every part
// of the head overlaps every other one from top to bottom; a part on a line of its own starts below the bottom of the
// others; a name that wraps beside the buttons still overlaps them), whether the name is shown whole (none of it cut
// off), whether every part stays inside the head, and how many buttons there are.
const heads = p => p.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head')].map(h => {
  const parts = [h.querySelector('.code-name'), ...h.querySelectorAll('.code-tools button')].map(x => x.getBoundingClientRect());
  const box = h.getBoundingClientRect();
  const n = h.querySelector('.code-name');
  return { name: n.textContent.trim(), oneLine: Math.max(...parts.map(r => r.top)) < Math.min(...parts.map(r => r.bottom)), whole: n.scrollWidth <= n.clientWidth + 1,
    inside: parts.every(r => r.right <= box.right + 0.5 && r.left >= box.left - 0.5), buttons: parts.length - 1 };
}));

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

// The check of the person of this step found the heads of blocks named after a file pushed onto two rows by Wrap lines,
// where the base kept them on one: main.py at 320 px, src/report_builder.py and deploy/install-server.sh at 390 px, and
// on a computer of 900 px with the list open (a conversation of 562 px, where the words of the buttons show); the fix
// round found the same for a path of 55 letters on a computer of 1280 px. The buttons now stay beside the name, which
// wraps in its own column where it must, and up to 640 px Wrap lines shows its icon only.
const LONG_NAME = 'src/a-folder-with-a-long-name/trees-and-their-leaves.js';
const NAMED = `Here:\n\n${FENCE}python src/report_builder.py\n${PY}\n${FENCE}\n\n${FENCE}bash deploy/install-server.sh\n${LINE}\n${FENCE}\n\n`
  + `${FENCE}js ${LONG_NAME}\nconsole.log(1)\n${FENCE}\n\nEnd.`;
test('at 320 px the head of a code block keeps its buttons on one line, also one named after a file, and on a computer the lines do not wrap by default', async () => {
  const ui = await open(app, { viewport: { width: 320, height: 568 }, context: { isMobile: true, hasTouch: true } }), { page } = ui;
  try {
    await chat(ui, REPLY + `\n\nAs a file:\n\n${FENCE}python main.py\n${PY}\n${FENCE}\n\nEnd.`, /End\./);
    const got = await heads(page);
    assert.deepEqual(got, [{ name: 'bash', oneLine: true, whole: true, inside: true, buttons: 4 }, { name: 'python', oneLine: true, whole: true, inside: true, buttons: 5 },
      { name: 'main.py', oneLine: true, whole: true, inside: true, buttons: 5 }], 'one line each: ' + JSON.stringify(got));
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

test('the head of a block named after a file keeps its buttons beside the name on a phone of 390 px, in a conversation of 562 px and on a computer', async () => {
  const ONE = [{ name: 'src/report_builder.py', oneLine: true, whole: true, inside: true, buttons: 5 }, { name: 'deploy/install-server.sh', oneLine: true, whole: true, inside: true, buttons: 4 },
    { name: LONG_NAME, oneLine: true, whole: true, inside: true, buttons: 4 }];
  const ui = await open(app, PHONE), { page } = ui;
  try {
    await chat(ui, NAMED, /End\./);
    const got = await heads(page);
    assert.deepEqual(got, ONE, 'beside the name on a phone: ' + JSON.stringify(got));
  } finally { await ui.close(); }
  // A computer of 900 px with the list of chats open: the words of Copy and Download show, Wrap lines is an icon with its
  // name and its tip.
  const desk = await open(app, { viewport: { width: 900, height: 800 } });
  try {
    await chat(desk, NAMED, /End\./);
    // The width the rules of the code head go by: that of the conversation inside its padding.
    const width = await desk.page.evaluate(() => { const t = document.getElementById('thread'), s = getComputedStyle(t); return t.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });
    assert.ok(width > 520 && width <= 640, 'a conversation between 520 and 640 px: ' + width);
    const got = await heads(desk.page);
    assert.deepEqual(got, ONE, 'beside the name at 900 px: ' + JSON.stringify(got));
    const shown = await desk.page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code > .code-head .code-tools button')].slice(0, 5).map(b => {
      const s = b.querySelector('span'); return [b.textContent.trim(), s.getBoundingClientRect().width > 2, b.title];
    }));
    assert.deepEqual(shown, [['Run', true, 'Run this Python code in your browser'], ['Copy', true, 'Copy the code'], ['Download', true, 'Download report_builder.py'],
      ['Wrap lines', false, 'Wrap long lines in the code blocks on this device'], ['Canvas', true, 'Open in the canvas to edit with Sleutel']]);
  } finally { await desk.close(); }
  // A computer of 1280 px: every button with its words, beside the name; the long path wraps beside them.
  const wide = await open(app, { viewport: { width: 1280, height: 800 } });
  try {
    await chat(wide, NAMED, /End\./);
    const got = await heads(wide.page);
    assert.deepEqual(got, ONE, 'beside the name at 1280 px: ' + JSON.stringify(got));
    assert.deepEqual(await wide.page.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child .code-wrap')].map(b => b.querySelector('span').getBoundingClientRect().width > 2)), [true, true, true]);
  } finally { await wide.close(); }
});

// The check of the person of this step: pressing Wrap lines moved the block it was pressed in, and the button itself, out
// of sight (the lines of the blocks above it wrap and push it down, and the browser keeps the top of the screen in place,
// not the button): on a phone from 422 to 1304 px in a window of 844. The button pressed now stays where it was on the
// screen, on and off, by touch and from the keyboard, where the focus stays on it.
test('Wrap lines keeps the button pressed where it was on the screen, by touch on a phone and from the keyboard on a computer', async () => {
  const lines = k => Array.from({ length: 20 }, (_, j) => `echo "step ${k}.${j}: ${'some words of a long command line '.repeat(3)}"`).join('\n');
  const reply = `First:\n\n${FENCE}bash\n${lines(1)}\n${FENCE}\n\nSecond:\n\n${FENCE}bash\n${lines(2)}\n${FENCE}\n\nEnd.`;
  for (const [opts, how] of [[PHONE, 'tap'], [{ viewport: { width: 1280, height: 800 } }, 'key']]) {
    const ui = await open(app, opts), { page } = ui;
    try {
      await chat(ui, reply, /End\./);
      const second = page.locator('#thread .msg-assistant:last-child .code').nth(1).locator('.code-head .code-wrap');
      // The head of the second block in the middle of the screen, the tail of the first block above it.
      await second.evaluate(b => { document.getElementById('scroll').scrollTop += b.getBoundingClientRect().top - innerHeight / 2; });
      await sleep(200);
      const place = () => page.evaluate(() => {
        const [a, b] = [...document.querySelectorAll('#thread .msg-assistant:last-child .code')], w = b.querySelector('.code-wrap');
        return { top: Math.round(w.getBoundingClientRect().top), first: Math.round(a.getBoundingClientRect().height), focus: document.activeElement === w };
      });
      const was = await place();
      assert.ok(Math.abs(was.top - (await page.evaluate(() => innerHeight)) / 2) <= 2, 'in the middle of the screen: ' + JSON.stringify(was));
      if (how === 'key') await second.focus();
      for (const on of ['on', null]) {
        if (how === 'tap') await second.tap(); else await page.keyboard.press('Enter');
        await page.waitForFunction(on => document.documentElement.getAttribute('data-code-wrap') === on, on);
        await sleep(400);
        const now = await place();
        assert.ok(on ? now.first > was.first + 100 : Math.abs(now.first - was.first) <= 1, 'the first block ' + (on ? 'got longer' : 'is as it was') + ': ' + JSON.stringify([was, now]));
        assert.ok(Math.abs(now.top - was.top) <= 1, `${how} ${on || 'off'}: the button stays where it was: ` + JSON.stringify([was, now]));
        if (how === 'key') assert.ok(now.focus, 'the focus stays on it');
      }
    } finally { await ui.close(); }
  }
});

// The second check of this step: in an answer of another model under a reply (features/compare.js, a box of at most
// 380 px that scrolls of its own), Wrap lines kept the button's place on the screen but scrolled it out of its box,
// where nobody could see it, with the focus on it: the blocks of the reply above the box got longer too, which moved the
// box itself, and the box was scrolled by the whole move. Each box now keeps the button where it stood in that box, so
// the button stays where it was on the screen and in sight.
const longLines = (k, n) => Array.from({ length: n }, (_, j) => `echo "step ${k}.${j}: ${'some words of a long command line '.repeat(3)}"`).join('\n');
async function plantCompare(ui, reply, others) {
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.page.evaluate(([reply, others]) => {
    const sl = window.__sl, at = Date.now(), id = 'cw' + at.toString(36);
    const compare = others.map((text, k) => ({ id: `cmp-${k}-${id}`, prov: 'anthropic', model: k ? 'claude-sonnet-5' : 'claude-haiku-5-5', text }));
    sl.chats.push({ id, title: 'Compared', createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Go' }] },
      { role: 'assistant', content: [{ type: 'text', text: reply }], provider: 'anthropic', model: 'claude-haiku-5-5', compare }] });
    sl.saveChats(); sl.openChat(id);
  }, [reply, others]);
  await ui.page.waitForSelector('#thread .cmp-body .code-head .code-wrap');
}
test('Wrap lines in an answer of another model keeps the button where it was on the screen and in sight in its box', async () => {
  const reply = `Mine:\n\n${FENCE}bash\n${longLines(1, 30)}\n${FENCE}\n\nEnd.`;
  const other = `Other:\n\n${FENCE}bash\n${longLines(2, 30)}\n${FENCE}\n\n${FENCE}bash\n${longLines(3, 10)}\n${FENCE}\n\nEnd.`;
  for (const [opts, how] of [[{ viewport: { width: 1280, height: 800 } }, 'key'], [PHONE, 'tap']]) {
    const ui = await open(app, opts), { page } = ui;
    try {
      await plantCompare(ui, reply, [other]);
      for (const which of [0, 1]) {
        const btn = page.locator('#thread .cmp-body .code').nth(which).locator('.code-head .code-wrap');
        // The head of the block near the top of its box, and in the middle of the screen.
        await btn.evaluate(b => { const c = b.closest('.cmp-body'); c.scrollTop += b.getBoundingClientRect().top - c.getBoundingClientRect().top - 40; });
        await btn.evaluate(b => { document.getElementById('scroll').scrollTop += b.getBoundingClientRect().top - innerHeight / 2; });
        await sleep(200);
        // Where the button is, and whether it can be seen: the point at its middle is the button, inside its box and the screen.
        const look = () => btn.evaluate(b => {
          const r = b.getBoundingClientRect(), c = b.closest('.cmp-body').getBoundingClientRect(), y = r.top + r.height / 2, hit = document.elementFromPoint(r.left + r.width / 2, y);
          return { top: Math.round(r.top), seen: !!hit && b.contains(hit) && y > c.top && y < c.bottom && y > 0 && y < innerHeight, focus: document.activeElement === b };
        });
        const was = await look();
        assert.ok(was.seen, 'in sight before: ' + JSON.stringify(was));
        if (how === 'key') await btn.focus();
        for (const on of ['on', null]) {
          if (how === 'tap') await btn.tap(); else await page.keyboard.press('Enter');
          await page.waitForFunction(on => document.documentElement.getAttribute('data-code-wrap') === on, on);
          await sleep(400);
          const now = await look();
          assert.ok(Math.abs(now.top - was.top) <= 1 && now.seen, `${how} block ${which} ${on || 'off'}: the button stays where it was, in sight: ` + JSON.stringify([was, now]));
          if (how === 'key') assert.ok(now.focus, 'the focus stays on it');
        }
      }
    } finally { await ui.close(); }
  }
});

// The second check of this step: as the head of a block named after a file no longer wrapped, its name was squeezed into
// a column of one to four letters, hundreds of pixels high, wherever the buttons left little room beside it: a named
// block in a numbered list on a phone of 320 px (and in a list in that list), and in two answers of other models side by
// side on a computer. The buttons now go on a row below the name there, as they did before Wrap lines, and stay beside it
// where the name has room for a few letters a line.
const headsIn = (p, sel) => p.evaluate(sel => [...document.querySelectorAll(sel)].map(h => {
  const n = h.querySelector('.code-name'), box = h.getBoundingClientRect(), r = n.getBoundingClientRect();
  return { name: n.textContent.trim(), file: n.classList.contains('is-file'), width: Math.round(r.width), height: Math.round(box.height), whole: n.scrollWidth <= n.clientWidth + 1,
    inside: [...h.querySelectorAll('.code-tools button')].every(b => { const q = b.getBoundingClientRect(); return q.right <= box.right + 0.5 && q.left >= box.left - 0.5; }) };
}), sel);
// Each name whole, a file's name at least 40 px wide (a language such as bash is shorter than that), no head over 80 px.
const roomy = got => got.every(h => h.whole && h.inside && (!h.file || h.width >= 40) && h.height <= 80);
test('a block named after a file in a numbered list on a phone of 320 px, and in two compared answers on a computer, shows its name whole', async () => {
  const LONG = 'x = "' + 'a long value that goes on '.repeat(12) + '"';
  const item = (n, name) => `${n}. Make the file:\n\n   ${FENCE}python ${name}\n   ${LONG}\n   ${FENCE}\n`;
  const list = 'Steps:\n\n' + item(1, 'main.py') + '\n' + item(2, 'src/report_builder.py') + '\n' + item(3, 'app/services/payment_gateway.py')
    + '\n   - nested:\n\n     ' + FENCE + 'python tests/test_report.py\n     ' + LONG + '\n     ' + FENCE + '\n\nEnd.';
  const ui = await open(app, { viewport: { width: 320, height: 568 }, context: { isMobile: true, hasTouch: true } }), { page } = ui;
  try {
    await chat(ui, list, /End\./);
    const got = await headsIn(page, '#thread .msg-assistant:last-child .code > .code-head');
    assert.deepEqual(got.map(h => h.name), ['main.py', 'src/report_builder.py', 'app/services/payment_gateway.py', 'tests/test_report.py']);
    assert.ok(roomy(got), 'each name whole, a file\'s at least 40 px wide, the head no higher than 80 px: ' + JSON.stringify(got));
  } finally { await ui.close(); }
  const desk = await open(app, { viewport: { width: 1280, height: 800 } });
  try {
    const other = `Other:\n\n${FENCE}python src/report_builder.py\nprint(1)\n${FENCE}\n\n${FENCE}bash\necho hi\n${FENCE}\n\nEnd.`;
    await plantCompare(desk, 'Mine.', [other, other]);
    const got = await headsIn(desk.page, '#thread .cmp-body .code > .code-head');
    assert.deepEqual(got.map(h => h.name), ['src/report_builder.py', 'bash', 'src/report_builder.py', 'bash']);
    assert.ok(roomy(got), 'each name whole, a file\'s at least 40 px wide, the head no higher than 80 px: ' + JSON.stringify(got));
  } finally { await desk.close(); }
});
