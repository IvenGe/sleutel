'use strict';
// The shape of the front end, checked without a browser.
//   node --test test/arch.test.js
// The modules under web/app are layered: a module may use its own layer and the layers below it, never one above.
//   core      settings, storage, the chats in memory, sync: knows nothing of the screen
//   chat      talking to the models: providers, request formats, the send loop
//   ui files  the general parts of the screen, and the files made from a reply
//   features sandbox paired   what Sleutel can do; they plug into the layers below (paired: the user's own devices)
//   main.js   the one place that knows every part and puts them together
// A lower layer reaches a higher one only through what main.js hands it (a list, a listener), not by importing it.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'web', 'app');
const LAYER = { core: 0, chat: 1, ui: 2, files: 2, features: 3, sandbox: 3, paired: 3 };
const TOP = ['main.js', 'testhook.js'];                       // these two may import anything; nothing imports them

// Imports that still point up. This list may only get shorter: take a line out when the import is gone.
const KNOWN_UPWARD = `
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
  const reexport = /^export\s[^'"]*?\sfrom\s*['"]([^'"]+)['"]/gm;     // "export { a } from './b.js'" leans on b.js as an import does
  while ((m = reexport.exec(text))) out.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])));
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

// What the lower layers tell (core/events.js) is heard by the listeners main.js adds. For none of it to be missed,
// nothing may be told before they are there. So no module tells anything while it loads, the modules load in one go
// (a module that waits while it loads would let timers and answers of the server in between), and main.js adds
// every listener before it starts the app. A statement at the start of a line is one its module runs while it loads.
const linesOf = f => fs.readFileSync(path.join(APP, f), 'utf8').split('\n');

test('nothing is told before main.js listens: no module tells or waits while it loads', () => {
  // TELLS names emit and the functions that tell today. When you make another function tell, add it here.
  const TELLS = /^(emit|ensureModel|refreshModels|saveChats)\(|^SYNC\.(init|pull|push|resume|signOut)\(/;
  const WAITS = /^(await\b|for await\b|(export\s+)?(const|let|var)\s+([\w$]+|\{[^}=]*\}|\[[^\]=]*\])\s*=\s*await\b)/;
  for (const f of files) linesOf(f).forEach((line, i) => {
    assert.ok(f === 'main.js' || !TELLS.test(line), `${f}:${i + 1} tells something while the module loads, before main.js has added its listeners`);
    assert.ok(!WAITS.test(line), `${f}:${i + 1} waits while the module loads: the modules have to load in one go`);
  });
});

test('main.js adds its listeners before it starts the app', () => {
  const STARTS = /^(applyTheme|paintChrome|buildKeyBlocks|paintUser|ensureModel|setSide|renderAll|refreshModels)\(|^SYNC\.init\(/;
  const lines = linesOf('main.js'), start = lines.findIndex(l => STARTS.test(l));
  assert.notStrictEqual(start, -1, 'main.js no longer starts the app with a call this test knows: name its first call in STARTS');
  lines.forEach((l, i) => assert.ok(!/^on\(/.test(l) || i < start,
    `main.js:${i + 1} adds a listener after the app was started on line ${start + 1}: what is told before it is missed`));
});

// What is told is heard only by the listeners of that very name: spelt another way it reaches nobody, and nothing
// fails. So every name that is told has a listener, and every name that is listened to is told somewhere. The test
// reads the calls of on() and emit() of core/events.js, so their names have to be written out where they are called.
test('every event that is told is listened to, and every event that is listened to is told', () => {
  const told = new Map(), heard = new Map(), note = (map, name, where) => map.set(name, [...(map.get(name) || []), where]);
  for (const f of files) {
    if (f === 'core/events.js') continue;
    const text = fs.readFileSync(path.join(APP, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''), local = {};
    for (const m of text.matchAll(/^import\s*([^'"]*?)\s*from\s*['"]([^'"]+)['"]/gm)) {
      if (path.posix.normalize(path.posix.join(path.posix.dirname(f), m[2])) !== 'core/events.js') continue;
      const named = /^\{([^}]*)\}$/.exec(m[1].trim());
      assert.ok(named, `${f} imports core/events.js as "${m[1].trim()}": import on and emit by name, so that this test sees where they are called`);
      for (const part of named[1].split(',').map(s => s.trim()).filter(Boolean)) { const [name, as = name] = part.split(/\s+as\s+/); local[as] = name; }
    }
    for (const [as, name] of Object.entries(local)) {
      const call = new RegExp(`(?<![\\w$.])${as.replace(/\$/g, '\\$')}\\(\\s*(?:(['"])([^'"\\n]+)\\1)?`, 'g');
      for (const m of text.matchAll(call)) {
        const where = `${f}:${text.slice(0, m.index).split('\n').length}`;
        assert.ok(m[2] !== undefined, `${where} calls ${name}() without its name written out: write the name of the event there`);
        note(name === 'emit' ? told : heard, m[2], where);
      }
    }
  }
  const list = (map, other) => [...map].filter(([n]) => !other.has(n)).map(([n, where]) => `'${n}' (${where.join(', ')})`);
  assert.ok(told.size > 0 && heard.size > 0, 'this test no longer finds the calls of on() and emit()');
  const unheard = list(told, heard), untold = list(heard, told);
  assert.deepStrictEqual(unheard, [], 'told, but nobody listens to that name (is it spelt the same where main.js listens?):\n  ' + unheard.join('\n  '));
  assert.deepStrictEqual(untold, [], 'listened to, but nothing tells that name (is it spelt the same where it is told?):\n  ' + untold.join('\n  '));
});

// The order in which the browser runs the modules while the page loads: each one after the modules it imports, in the
// order it names them, and none twice. What a module imports with import() runs later and does not count here.
function loadOrder() {
  const order = [], seen = new Set();
  const visit = f => {
    if (seen.has(f)) return;
    seen.add(f);
    const text = fs.readFileSync(path.join(APP, f), 'utf8');
    for (const m of text.matchAll(/^(?:import\s*(?:[^'"]*?\sfrom\s*)?|export\s[^'"]*?\sfrom\s*)['"]([^'"]+)['"]/gm)) visit(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1])));
    order.push(f);
  };
  visit('main.js');
  return order;
}

// A setting that a module adds to S while it loads gets its place among the keys of S in the order the modules load in,
// and that order changes with every import. The order of the keys counts: sync compares the settings as text to see
// whether they changed here, so another order makes every device send its settings once more, over what was changed on
// another device. So one module gives each of them its place, in the order they always had, and it runs before any of
// them. It names features, so it is a module of the features: the layers below know nothing of them. A statement at the
// start of a line is one its module runs while it loads; one that assigns S.<name> adds that setting. Settings added in
// another way (Object.assign(S, …), S[k] = …) cannot be named here, so they are refused.
test('the settings that modules add while they load have a fixed place, given before any of them loads', () => {
  const PLACES = /^\s*for \(const k of \[([^\]]*)\]\) if \(!\(k in S\)\) S\[k\] = undefined;$/, found = [];
  for (const f of files) linesOf(f).forEach((l, i) => { const m = PLACES.exec(l); if (m) found.push({ f, where: `${f}:${i + 1}`, names: [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) }); });
  assert.ok(found.length > 0, 'no module gives the settings of the features their place any more with the line this test knows');
  assert.strictEqual(found.length, 1, 'more than one module gives the settings of the features their place; keep the one in features/setting-places.js:\n  ' +
    found.map(p => p.where).join('\n  '));
  const [{ f: placer, where, names: placed }] = found;
  assert.ok(!TOP.includes(placer) && layerOf(placer) >= LAYER.features, `${where} names the settings of features, which the layer ${placer.split('/')[0]}/ may not know: ` +
    'it belongs to the features (features/setting-places.js)');
  assert.deepStrictEqual(placed.slice(0, 6), ['voice', 'spend', 'sandbox', 'prompts', 'mask', 'council'],
    'the first six keep the order they had before the front end was split into modules; a setting added later goes at the end');
  const added = [], unread = [];
  for (const f of files) if (f !== 'core/settings.js' && f !== placer) linesOf(f).forEach((l, i) => {
    if (!/^\S/.test(l) || /^(\/\/|\/\*|(export\s+)?(default\s+)?(async\s+)?function\b)/.test(l)) return;
    const now = l.split('=>')[0];
    for (const m of now.matchAll(/\bS\.([A-Za-z_$][\w$]*)\s*(?:\?\?|\|\||&&)?=(?!=)/g)) added.push({ name: m[1], f, where: `${f}:${i + 1}` });
    if (/\bObject\.(assign|defineProperty|defineProperties)\(\s*S\b|\bS\[[^\]]*\]\s*(?:\?\?|\|\||&&)?=(?!=)/.test(now)) unread.push(`${f}:${i + 1}`);
  });
  assert.deepStrictEqual(unread, [], 'these lines add settings while their module loads in a way this test cannot read: write each as S.<name> = … ' +
    'so that its name can be checked:\n  ' + unread.join('\n  '));
  assert.ok(added.length > 0, 'this test no longer finds the settings that modules add while they load');
  const loose = added.filter(a => !placed.includes(a.name)).map(a => `${a.name} (${a.where})`);
  assert.deepStrictEqual(loose, [], 'these settings are added while their module loads, so their place among the keys changes with the imports.\n' +
    `Add their names at the end of the list in ${placer}:\n  ` + loose.join('\n  '));
  const order = loadOrder(), first = order.indexOf(placer);
  assert.ok(first > -1, `the page does not load ${placer} while it loads`);
  const early = added.filter(a => order.includes(a.f) && order.indexOf(a.f) < first).map(a => `${a.name} (${a.where})`);
  assert.deepStrictEqual(early, [], `these settings are added by a module that loads before ${placer}, so they take a place of their own first. ` +
    `Import ${placer} in main.js right after core/settings.js:\n  ` + early.join('\n  '));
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
  // Only the layers that draw (ui, files, features, sandbox) make parts: below them such a name is something else, as
  // wireChat (core/wire.js: a chat in the shape it has on the wire) or showCommand (chat/formats: a command as text).
  const PART = /^wire[A-Z]|(Entry|Entries|Pill|Pills|Command|Settings)$/, NOT_PARTS = ['openSettings', 'saveSettings', 'setPills'];
  const body = mainBody(), missing = [];
  for (const f of files) if (!TOP.includes(f) && layerOf(f) >= LAYER.ui) for (const name of exportsOf(f)) if (PART.test(name) && !NOT_PARTS.includes(name) && !usedIn(body, name)) missing.push(`${name} (${f})`);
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
