'use strict';
// The two start scripts of index.html: script#startLook in the head sets the theme, More contrast, Reduce motion and
// the colour of the browser's bar, and script#startSide at the top of the app closes the sidebar, both before the page
// paints, from the settings this browser keeps. They run here in node:vm, with a pretend browser storage, matchMedia
// and document. Also here: the text colours of index.html reach 4.5:1 on the backgrounds they stand on.
//   node --test test/unit/start-script.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const script = id => {
  const m = new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`).exec(HTML);
  assert.ok(m, `index.html has script#${id}`);
  return m[1];
};

// A page as far as the start scripts see it: the html element with its data attributes, meta[name=theme-color],
// div#app with its classes, the browser storage (store; throws: storage that cannot be read) and the media queries that
// match (media, written without spaces). reads: the storage keys the scripts asked for.
function page({ store = {}, media = [], throws = false } = {}) {
  const dataset = {}, meta = { content: '#1b1a18' }, classes = new Set(), reads = [];
  const appEl = { classList: { add: c => classes.add(c), contains: c => classes.has(c) } };
  const ctx = {
    localStorage: { getItem: k => { if (throws) throw new Error('SecurityError'); reads.push(k); return Object.hasOwn(store, k) ? store[k] : null; } },
    matchMedia: q => ({ matches: media.includes(q.replace(/\s+/g, '')) }),
    document: {
      documentElement: { dataset },
      querySelector: s => (s === 'meta[name=theme-color]' ? meta : null),
      getElementById: id => (id === 'app' ? appEl : null),
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = id => vm.runInContext(script(id), ctx);
  return { ctx, dataset, meta, classes, reads, start() { run('startLook'); run('startSide'); return this; } };
}
const settings = s => JSON.stringify(s);
// A phone, as the start script asks for one (written without spaces): a narrow window, or a short one with a touch
// screen (a phone held sideways), as core/dom.js isSmall asks.
const PHONE = '(max-width:820px),(pointer:coarse)and(max-height:500px)', LIGHT = '(prefers-color-scheme:light)';

test('light theme and a closed sidebar are set before the page paints', () => {
  // Where the scripts stand: the first right after meta[name=theme-color] (before the style sheet, so the first paint
  // has the theme), the second right after the opening tag of div#app (before the sidebar is drawn).
  assert.match(HTML, /<meta name="theme-color" content="#1b1a18">\s*<script id="startLook">/);
  assert.match(HTML, /<div class="app" id="app">\s*<script id="startSide">/);
  assert.ok(HTML.indexOf('id="startLook"') < HTML.indexOf('<style'), 'the theme is set before the style sheet');

  // Light, with More contrast and Reduce motion, and the sidebar closed on a computer.
  let p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'light', sideClosed: true, look: { contrast: 'more', motion: 'reduce' } }) } }).start();
  assert.deepEqual({ ...p.dataset }, { theme: 'light', contrast: 'more', motion: 'reduce' });
  assert.equal(p.meta.content, '#f4f3f0');
  assert.equal(p.ctx.sleutelStartSide, true);
  assert.ok(p.classes.has('side-closed'), 'the sidebar a person closed on a computer stays closed from the start');

  // A computer with the sidebar open: it stays open. A phone: always closed, whatever the computer did.
  p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'light' }) } }).start();
  assert.equal(p.dataset.theme, 'light');
  assert.equal(p.classes.has('side-closed'), false);
  p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'light' }) }, media: [PHONE] }).start();
  assert.ok(p.classes.has('side-closed'), 'on a phone the sidebar starts closed');

  // System follows the device: light when it is light, dark otherwise.
  p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'system' }) }, media: [LIGHT] }).start();
  assert.equal(p.dataset.theme, 'light'); assert.equal(p.meta.content, '#f4f3f0');
  p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'system' }) } }).start();
  assert.equal(p.dataset.theme, 'dark'); assert.equal(p.meta.content, '#1b1a18');
  // Contrast and Motion on System leave the attributes off, so that the device's own settings apply.
  p = page({ store: { 'sleutel.settings.v1': settings({ theme: 'dark', look: { accent: 'blue' } }) } }).start();
  assert.deepEqual({ ...p.dataset }, { theme: 'dark' });
});

test("an account's own settings are read", () => {
  const store = {
    'sleutel.account': 'ab12',
    'sleutel.u.ab12.settings.v1': settings({ theme: 'light', look: { contrast: 'more' } }),
    'sleutel.settings.v1': settings({ theme: 'dark', sideClosed: true }),     // from before accounts: not this account's
  };
  const p = page({ store }).start();
  assert.equal(p.dataset.theme, 'light');
  assert.equal(p.dataset.contrast, 'more');
  assert.equal(p.ctx.sleutelStartSide, false);
  assert.deepEqual(p.reads, ['sleutel.account', 'sleutel.u.ab12.settings.v1']);
  // Another account on the same browser has settings of its own.
  const q = page({ store: { ...store, 'sleutel.account': 'cd34', 'sleutel.u.cd34.settings.v1': settings({ theme: 'dark' }) } }).start();
  assert.equal(q.dataset.theme, 'dark');
  assert.equal(q.dataset.contrast, undefined);
});

test('broken or missing settings leave the defaults', () => {
  // Nothing kept yet: dark, nothing else, the sidebar open on a computer and closed on a phone.
  let p = page().start();
  assert.deepEqual({ ...p.dataset }, { theme: 'dark' });
  assert.equal(p.meta.content, '#1b1a18');
  assert.equal(p.classes.has('side-closed'), false);
  assert.ok(page({ media: [PHONE] }).start().classes.has('side-closed'));
  // Settings that cannot be read (broken, or not an object) change nothing: the page keeps data-theme='dark' of its
  // markup, and no error stops the page.
  for (const bad of ['{broken', '"text"', 'null', '[1,2]', '42']) {
    p = page({ store: { 'sleutel.settings.v1': bad } });
    assert.doesNotThrow(() => p.start(), bad);
    assert.ok(p.dataset.theme === undefined || p.dataset.theme === 'dark', bad);
    assert.equal(p.dataset.contrast, undefined, bad);
    assert.equal(p.meta.content, '#1b1a18', bad);
    assert.equal(p.classes.has('side-closed'), false, bad);
  }
  // Settings kept encrypted: what cannot be read is the default.
  p = page({ store: { 'sleutel.settings.v1': settings({ lock: { salt: 'x' }, enc: 'AAAA' }) } }).start();
  assert.deepEqual({ ...p.dataset }, { theme: 'dark' });
  // Storage that cannot be read at all (a browser that blocks it): the defaults, and the phone still closes the sidebar.
  p = page({ throws: true, media: [PHONE] });
  assert.doesNotThrow(() => p.start());
  assert.deepEqual({ ...p.dataset }, {});
  assert.ok(p.classes.has('side-closed'));
});

test('the start script names the same settings key as core/storage.js', () => {
  // core/storage.js, as a script: its exports become variables of the context.
  const src = fs.readFileSync(path.join(ROOT, 'web', 'app', 'core', 'storage.js'), 'utf8').replace(/^export\s+/gm, '');
  const keyOf = account => {
    const store = account ? { 'sleutel.account': account } : {};
    const ctx = { localStorage: { getItem: k => (Object.hasOwn(store, k) ? store[k] : null) } };
    vm.createContext(ctx);
    return vm.runInContext(src + '\n;LS_SET', ctx);
  };
  const readBy = account => page({ store: account ? { 'sleutel.account': account } : {} }).start().reads.at(-1);
  for (const account of ['', 'ab12', 'someone@example.com']) {
    assert.equal(readBy(account), keyOf(account), `the same key ${account ? 'for account ' + account : 'without an account'}`);
  }
  assert.equal(keyOf(''), 'sleutel.settings.v1');
  assert.equal(keyOf('ab12'), 'sleutel.u.ab12.settings.v1');
});

// The colour tokens of index.html: the declarations of the top-level :root blocks of each theme, in the order of the
// file (a later one wins), leaving out blocks inside @media and the More contrast blocks.
function tokens() {
  const css = HTML.slice(HTML.indexOf('>', HTML.indexOf('<style')) + 1, HTML.indexOf('</style>'));
  const dark = {}, light = {};
  let depth = 0, i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i), close = css.indexOf('}', i);
    if (open < 0 && close < 0) break;
    if (close >= 0 && (open < 0 || close < open)) { depth = Math.max(0, depth - 1); i = close + 1; continue; }
    const selector = css.slice(css.lastIndexOf('}', open) + 1, open).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (depth === 0 && /^:root(\[data-theme=["']light["']\])?$/.test(selector)) {
      const end = css.indexOf('}', open), into = selector === ':root' ? dark : light;
      for (const [, name, value] of css.slice(open + 1, end).matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) into[name] = value.trim();
      i = end + 1; continue;
    }
    depth++; i = open + 1;
  }
  return { dark, light: { ...dark, ...light } };
}
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = hex => { const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// A token's colour, following var(--other) to its value.
const colour = (T, name) => { let v = T[name]; for (let n = 0; n < 5 && /^var\(/.test(v); n++) v = T[/^var\((--[\w-]+)\)/.exec(v)[1]]; assert.match(String(v), /^#[0-9a-f]{3,6}$/i, `${name} is a colour`); return v; };

test('--text and --muted reach 4.5:1 on --bg, --side and --surface in both themes', () => {
  const T = tokens();
  for (const theme of ['dark', 'light']) {
    for (const fg of ['--text', '--muted']) {
      for (const bg of ['--bg', '--side', '--surface']) {
        const r = ratio(colour(T[theme], fg), colour(T[theme], bg));
        assert.ok(r >= 4.5, `${theme}: ${fg} ${colour(T[theme], fg)} on ${bg} ${colour(T[theme], bg)} is ${r.toFixed(2)}:1`);
      }
    }
  }
  // The dark palette is kept as it was.
  assert.equal(T.dark['--bg'], '#1b1a18'); assert.equal(T.dark['--text'], '#ece8df'); assert.equal(T.dark['--muted'], '#a8a296');
});

test('warnings have an amber of their own that reaches 4.5:1 on --bg, --side and --surface in both themes', () => {
  const T = tokens();
  for (const theme of ['dark', 'light']) {
    const warn = colour(T[theme], '--warn');
    assert.notEqual(warn.toLowerCase(), colour(T[theme], '--accent').toLowerCase(), `${theme}: --warn is not the accent`);
    for (const fg of ['--warn', '--danger', '--ok']) {
      for (const bg of ['--bg', '--side', '--surface']) {
        const r = ratio(colour(T[theme], fg), colour(T[theme], bg));
        assert.ok(r >= 4.5, `${theme}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
      }
    }
  }
});

// The colours of More contrast: the blocks of the setting (data-contrast='more') and of the device's own setting while
// Contrast is System (@media (prefers-contrast:more)), per theme.
function moreContrast() {
  const css = HTML.slice(HTML.indexOf('>', HTML.indexOf('<style')) + 1, HTML.indexOf('</style>'));
  const block = selector => {
    const m = new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}').exec(css);
    assert.ok(m, `index.html has ${selector}`);
    return Object.fromEntries([...m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map(([, name, value]) => [name, value.trim()]));
  };
  return { dark: block(":root[data-contrast='more']"), light: block(":root[data-contrast='more'][data-theme='light']"),
    deviceDark: block(':root:not([data-contrast])'), deviceLight: block(":root[data-theme='light']:not([data-contrast])") };
}

test('More contrast: the edges of fields reach 3:1 on --bg, --side, --surface and --surface-2 in both themes, the separators stay lighter', () => {
  const T = tokens(), M = moreContrast();
  // The device asking for more contrast gives the same colours as the setting.
  assert.deepEqual(M.deviceDark, M.dark);
  assert.deepEqual(M.deviceLight, M.light);
  // In the light theme the light block comes on top of the one of both themes.
  const more = { dark: { ...T.dark, ...M.dark }, light: { ...T.light, ...M.dark, ...M.light } };
  for (const theme of ['dark', 'light']) {
    const C = more[theme], on = (fg, bg) => ratio(colour(C, fg), colour(C, bg));
    for (const bg of ['--bg', '--side', '--surface', '--surface-2']) {
      assert.ok(on('--line', bg) >= 3, `${theme}: --line ${colour(C, '--line')} on ${bg} is ${on('--line', bg).toFixed(2)}:1`);
    }
    for (const bg of ['--bg', '--side', '--surface']) assert.ok(on('--muted', bg) >= 4.5, `${theme}: --muted on ${bg} is ${on('--muted', bg).toFixed(2)}:1`);
    // A separator is lighter than the edge of a field, and stronger than without More contrast.
    assert.ok(on('--line-soft', '--bg') < on('--line', '--bg'), `${theme}: --line-soft is lighter than --line`);
    assert.ok(on('--line-soft', '--bg') > ratio(colour(T[theme], '--line-soft'), colour(T[theme], '--bg')), `${theme}: --line-soft is stronger than without More contrast`);
  }
});

// Comments in code often carry the explanation, so they are text like any other: in the muted colour, they reach 4.5:1
// on the ground of code in both themes, and grow with More contrast as the other small texts do.
test('the comments in code reach 4.5:1 on the ground of code in both themes, also with More contrast', () => {
  const T = tokens(), M = moreContrast();
  const more = { dark: { ...T.dark, ...M.dark }, light: { ...T.light, ...M.dark, ...M.light } };
  for (const theme of ['dark', 'light']) {
    for (const [C, how] of [[T[theme], theme], [more[theme], theme + ' with More contrast']]) {
      const r = ratio(colour(C, '--tok-com'), colour(C, '--code-bg'));
      assert.ok(r >= 4.5, `${how}: --tok-com ${colour(C, '--tok-com')} on --code-bg ${colour(C, '--code-bg')} is ${r.toFixed(2)}:1`);
    }
    assert.ok(ratio(colour(more[theme], '--tok-com'), colour(more[theme], '--code-bg')) > ratio(colour(T[theme], '--tok-com'), colour(T[theme], '--code-bg')),
      `${theme}: More contrast makes the comments stronger`);
  }
});
