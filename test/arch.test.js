'use strict';
// The shape of the front end, checked without a browser.
//   node --test test/arch.test.js
// The modules under web/app are layered: a module may use its own layer and the layers below it, never one above.
//   core      settings, storage, the chats in memory, sync: knows nothing of the screen
//   chat      talking to the models: providers, request formats, the send loop
//   ui files  the general parts of the screen, and the files made from a reply
//   features sandbox   what Sleutel can do; they plug into the layers below
//   main.js   the one place that knows every part and puts them together
// A lower layer reaches a higher one only through what main.js hands it (a list, a listener), not by importing it.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'web', 'app');
const LAYER = { core: 0, chat: 1, ui: 2, files: 2, features: 3, sandbox: 3 };
const TOP = ['main.js', 'testhook.js'];                       // these two may import anything; nothing imports them

// Imports that still point up. This list may only get shorter: take a line out when the import is gone.
const KNOWN_UPWARD = `
chat/models.js -> ui/modes.js
chat/send.js -> features/canvas.js
chat/send.js -> features/compare.js
chat/send.js -> features/costs.js
chat/send.js -> features/council.js
chat/send.js -> features/kb.js
chat/send.js -> features/links.js
chat/send.js -> features/mask.js
chat/send.js -> features/memory.js
chat/send.js -> features/plan.js
chat/send.js -> features/voice.js
chat/send.js -> sandbox/api.js
chat/send.js -> sandbox/tool.js
chat/send.js -> ui/composer.js
chat/send.js -> ui/markdown.js
chat/send.js -> ui/navigation.js
chat/send.js -> ui/settings.js
chat/send.js -> ui/sidebar.js
chat/send.js -> ui/steps.js
chat/send.js -> ui/thread.js
chat/send.js -> ui/toast.js
chat/system.js -> features/memory.js
chat/system.js -> features/python.js
chat/system.js -> features/visuals.js
chat/versions.js -> ui/navigation.js
chat/versions.js -> ui/thread.js
chat/versions.js -> ui/toast.js
core/save.js -> ui/toast.js
core/sync.js -> chat/models.js
core/sync.js -> ui/lock.js
core/sync.js -> ui/navigation.js
core/sync.js -> ui/theme.js
core/sync.js -> ui/toast.js
core/vault.js -> ui/toast.js
ui/markdown.js -> features/canvas.js
ui/markdown.js -> features/python.js
ui/markdown.js -> features/visuals.js
ui/sidebar.js -> features/projects.js
ui/sidebar.js -> features/shares.js
ui/steps.js -> sandbox/tool.js
ui/thread.js -> features/canvas.js
ui/thread.js -> features/compare.js
ui/thread.js -> features/mask.js
ui/thread.js -> features/prompts.js
ui/thread.js -> features/voice.js
ui/thread.js -> sandbox/tool.js
`.split('\n').map(s => s.trim()).filter(Boolean);

function modules(dir = APP, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) modules(p, out); else if (e.name.endsWith('.js')) out.push(path.relative(APP, p).split(path.sep).join('/'));
  }
  return out.sort();
}
function importsOf(file) {
  const text = fs.readFileSync(path.join(APP, file), 'utf8'), out = [];
  const re = /^import\s*(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]/gm; let m;
  while ((m = re.exec(text))) out.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
  const dyn = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dyn.exec(text))) if (m[1].startsWith('.')) out.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
  return out;
}
const layerOf = f => TOP.includes(f) ? 9 : LAYER[f.split('/')[0]];
const files = modules();

test('every module is in a known layer, and every import points at a module that exists', () => {
  for (const f of files) {
    assert.notStrictEqual(layerOf(f), undefined, `${f} is not in a folder this test knows: ${Object.keys(LAYER).join(', ')}`);
    for (const to of importsOf(f)) assert.ok(files.includes(to), `${f} imports ${to}, which does not exist`);
  }
});

test('nothing imports the two modules at the top (main.js itself loads the test hook)', () => {
  for (const f of files) for (const to of importsOf(f)) assert.ok(!TOP.includes(to) || (f === 'main.js' && to === 'testhook.js'), `${f} imports ${to}`);
});

test('no module imports from a layer above its own', () => {
  const up = [];
  for (const f of files) for (const to of importsOf(f)) if (layerOf(f) < layerOf(to)) up.push(`${f} -> ${to}`);
  const fresh = [...new Set(up)].filter(e => !KNOWN_UPWARD.includes(e));
  assert.deepStrictEqual(fresh, [], 'new imports that point up a layer:\n  ' + fresh.join('\n  ') + '\nHand the lower module what it needs from main.js instead.');
  const gone = KNOWN_UPWARD.filter(e => !up.includes(e));
  assert.deepStrictEqual(gone, [], 'these imports are gone: take them out of KNOWN_UPWARD in this test:\n  ' + gone.join('\n  '));
});

test('the page preloads every module, and nothing that is not there', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const pre = [...html.matchAll(/<link rel="modulepreload" href="\/app\/([^"]+)">/g)].map(m => m[1]).sort();
  assert.deepStrictEqual(pre, files, 'the modulepreload lines of index.html and the files under web/app differ');
  assert.match(html, /<script type="module" src="\/app\/main\.js"><\/script>/);
});

// The parts of the + menu, the pills, the / commands, the pages of Settings, the painters and the wiring reach the screen
// only through the lists in main.js. A part that falls out of its list leaves the page loading as before, with that part
// simply missing, so these two tests look for one: a part that main.js does not name, and a name main.js imports and
// then does not use. Below its import lines, main.js is read without its comments.
const mainBody = () => fs.readFileSync(path.join(APP, 'main.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/^import\b[^;]*;/gm, '');
const usedIn = (text, name) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text);
function exportsOf(file) {
  const text = fs.readFileSync(path.join(APP, file), 'utf8'), out = []; let m;
  const re = /^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/gm;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}

test('every part a module makes for a list in main.js is named there', () => {
  // A part is named for what it is: wireX, or xEntry, xPill(s), xCommand, xSettings. These verbs only end like one.
  const PART = /^wire[A-Z]|(Entry|Entries|Pill|Pills|Command|Settings)$/, NOT_PARTS = ['openSettings', 'saveSettings', 'setPills'];
  const body = mainBody(), missing = [];
  for (const f of files) if (!TOP.includes(f)) for (const name of exportsOf(f)) if (PART.test(name) && !NOT_PARTS.includes(name) && !usedIn(body, name)) missing.push(`${name} (${f})`);
  assert.deepStrictEqual(missing, [], 'main.js does not name these parts, so they are on no list and the page goes without them:\n  ' + missing.join('\n  '));
});

test('main.js uses every name it imports', () => {
  const text = fs.readFileSync(path.join(APP, 'main.js'), 'utf8'), body = mainBody(), names = [];
  for (const [, what] of text.matchAll(/^import\s+([^'"]+?)\s+from\s*['"]/gm)) {
    for (const part of what.replace(/[{}]/g, ',').split(',')) { const n = part.trim().split(/\s+as\s+/).pop().replace(/^\*\s*/, ''); if (n) names.push(n); }
  }
  const unused = names.filter(n => !usedIn(body, n));
  assert.deepStrictEqual(unused, [], 'main.js imports these names and then does not use them. If a part fell out of its list, put it back; if '
    + 'the name is no longer needed, keep only the import statement (import \'./x.js\';), so that the modules still load in the same order:\n  ' + unused.join('\n  '));
});
