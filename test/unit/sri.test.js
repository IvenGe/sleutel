'use strict';
// The scripts Sleutel takes from a CDN carry the hash of the file they were made for (Subresource Integrity): the
// browser runs such a file only when its bytes give that hash, so a CDN, or anything in between, that hands out a
// changed file has it refused instead of run with the rights of the page. One table holds every hash: HASHES in
// web/app/files/libs.js. Checked here without a browser, from the files as text: the tags of index.html, every CDN
// address in web/app, the two libraries a preview loads, and each hash against the copy of the file that the browser
// tests keep (os.tmpdir()/sleutel-ui-cdn; a file that is not there is skipped).
//   node --test test/unit/sri.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..'), APP = path.join(ROOT, 'web', 'app');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
// An address on one of the two CDNs, as a string in the code: a file, or a folder when it ends with /.
const CDN = /https:\/\/(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\/[^'"`\s)]*/g;
// The folders on a CDN that web/app names: what is loaded from each, or why nothing of it has a hash. A folder that
// is not here fails the test, so that a new one (or a new version of one) gets its files into HASHES.
const FOLDERS = {
  // features/mask.js: the script of pdf.js, and its worker, which mask.js fetches as text (checkedText reads it).
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/': { files: ['pdf.min.js', 'pdf.worker.min.js'] },
  // features/python.js: Pyodide is loaded by importScripts in a worker, which takes no hash.
  'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/': { none: 'importScripts takes no hash' },
  // files/glyphs.js: fonts for a PDF, fetched as bytes that run no code.
  'https://cdn.jsdelivr.net/npm/': { none: 'fonts, not code' },
};

// HASHES as files/libs.js writes it: an object of strings only, read with node:vm.
function hashes() {
  const m = /export const HASHES = (?:Object\.freeze\()?(\{[\s\S]*?\n\})\)?;/.exec(read('web/app/files/libs.js'));
  assert.ok(m, 'files/libs.js exports HASHES');
  return { ...vm.runInNewContext('(' + m[1] + ')') };
}
// The script tags of index.html that load from another site, outside its comments: [tag, src].
const outsideTags = html => [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<script\b[^>]*>/g)]
  .map(m => [m[0], (/\ssrc="([^"]*)"/.exec(m[0]) || [])[1]]).filter(([, src]) => src && /^(https?:)?\/\//.test(src));
const sha384 = bytes => 'sha384-' + crypto.createHash('sha384').update(bytes).digest('base64');

test('every script tag of index.html that loads from another site has a sha384 integrity and crossorigin anonymous, after its src', () => {
  const tags = outsideTags(read('index.html'));
  assert.equal(tags.length, 4, 'marked, DOMPurify, highlight.js and JSZip: ' + tags.map(t => t[0]).join(' '));
  // src stays the first attribute: the install test and the service worker (web/sw.js outsideOf) find the libraries so.
  for (const [tag] of tags) assert.match(tag, /^<script src="https:\/\/[^"]+" integrity="sha384-[A-Za-z0-9+/]{64}" crossorigin="anonymous">$/);
  const H = hashes();
  for (const [tag, src] of tags) assert.equal(/ integrity="([^"]+)"/.exec(tag)[1], H[src], `the hash of ${src} is the one of HASHES`);
});

// The sanitizer of every reply (ui/markdown.js) is the newest DOMPurify 3.x that cdnjs gave when its hooks were last run
// against it: 3.5.2 on 2026-12-24, which copies the arrays of its config against prototype pollution. A tag that goes
// back to an older one fails here.
test('the page loads DOMPurify 3.5.2 or a newer 3.x', () => {
  const src = outsideTags(read('index.html')).map(([, s]) => s).find(s => s.includes('/dompurify/'));
  const [maj, min, patch] = (/\/dompurify\/(\d+)\.(\d+)\.(\d+)\/purify\.min\.js$/.exec(src || '') || []).slice(1).map(Number);
  assert.equal(maj, 3, src);
  assert.ok(min > 5 || (min === 5 && patch >= 2), `${src} is older than 3.5.2`);
});

test('every CDN script address in web/app is in HASHES, and HASHES holds nothing else', () => {
  const want = new Set(), H = hashes();
  for (const file of fs.readdirSync(APP, { recursive: true }).filter(f => f.endsWith('.js')).sort()) {
    if (file === path.join('files', 'libs.js')) continue;      // the table itself
    for (const [url] of fs.readFileSync(path.join(APP, file), 'utf8').matchAll(CDN)) {
      if (!url.endsWith('/')) { want.add(url); continue; }
      assert.ok(FOLDERS[url], `${file} names the folder ${url}: add it to FOLDERS of this test with the files loaded from it`);
      for (const name of FOLDERS[url].files || []) want.add(url + name);
    }
  }
  for (const [, src] of outsideTags(read('index.html'))) want.add(src);
  assert.deepEqual(Object.keys(H).sort(), [...want].sort());
  for (const [url, hash] of Object.entries(H)) assert.match(hash, /^sha384-[A-Za-z0-9+/]{64}$/, url);
});

// The two functions of features/visuals.js that make a preview's page, run in node:vm with what they use: the string
// constants at the top of the file, HASHES (which the file imports from files/libs.js), fitDoc (which the helper takes
// by its source), esc, crypto for a nonce and the theme of the page.
function previewFns() {
  const text = read('web/app/features/visuals.js');
  const fn = name => { const at = text.indexOf(`\nfunction ${name}(`); assert.ok(at >= 0, `visuals.js has ${name}`); return text.slice(at, text.indexOf('\n}\n', at) + 3); };
  const consts = [...text.matchAll(/^const (?:[A-Z_]+ = (?:'[^'\n]*'|"[^"\n]*")(?:, |;$))+/gm)].map(m => m[0]).join('\n');
  const ctx = vm.createContext({ HASHES: hashes(), crypto: crypto.webcrypto, esc: s => s.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), document: { documentElement: { dataset: { theme: 'dark' } } } });
  vm.runInContext(consts + '\n' + fn('fitDoc') + fn('visHelper') + fn('visDoc'), ctx);
  return ctx;
}
const policyOf = doc => /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(doc)[1];
const scriptSrc = doc => /(?:^|; )script-src ([^;]*)/.exec(policyOf(doc))[1].split(' ');

test('the mermaid tag of visDoc and the html-to-image script of visHelper carry the hash HASHES gives them', () => {
  const ctx = previewFns(), H = hashes();
  const doc = ctx.visDoc('mermaid', 'graph TD; A-->B', 'v1');
  const tag = /<script src="(https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/mermaid\/[^"]+)"[^>]*>/.exec(doc);
  assert.ok(tag, 'the diagram page loads mermaid');
  assert.ok(H[tag[1]], `${tag[1]} is in HASHES`);
  assert.match(tag[0], / crossorigin="anonymous"/);
  assert.equal((/ integrity="([^"]*)"/.exec(tag[0]) || [])[1], H[tag[1]]);
  // The helper is a script in a string: it makes the script element of html-to-image when a picture is asked for.
  const helper = ctx.visHelper('v1'), src = /\.src='(https:\/\/cdn\.jsdelivr\.net\/npm\/html-to-image@[^']+)'/.exec(helper);
  assert.ok(src, 'the helper loads html-to-image');
  assert.ok(H[src[1]], `${src[1]} is in HASHES`);
  assert.equal((/\.integrity='([^']*)'/.exec(helper) || [])[1], H[src[1]]);
  assert.match(helper, /\.crossOrigin='anonymous'/);
  // A page of HTML or an SVG gets the helper once it runs its scripts; a still one has no script of Sleutel at all.
  for (const kind of ['html', 'svg']) {
    assert.ok(ctx.visDoc(kind, '<p>x</p>', 'v2', true).includes(`.integrity='${H[src[1]]}'`), `the ${kind} page that runs has the helper with the hash`);
    assert.doesNotMatch(ctx.visDoc(kind, '<p>x</p>', 'v2'), /<script/, `a still ${kind} page has no script of Sleutel`);
  }
});

// A Mermaid diagram runs without a click, and Mermaid 10.9.1 puts some labels into its page as HTML without cleaning
// them: its page lets no inline code of the reply run (no 'unsafe-inline', so no onerror= either), only Sleutel's own
// two scripts, by a nonce made anew for each page, and the two library files at their exact address.
test('a Mermaid page runs only the scripts of Sleutel, by a nonce of its own, and its two library files', () => {
  const ctx = previewFns(), doc = ctx.visDoc('mermaid', 'graph TD; A-->B', 'v1');
  const src = scriptSrc(doc), nonce = (/^'nonce-([0-9a-f]{32})'$/.exec(src[0]) || [])[1];
  assert.ok(nonce, 'a nonce of 16 random bytes: ' + src.join(' '));
  assert.deepEqual(src.slice(1), ['https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js', 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js']);
  const inline = [...doc.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]).filter(a => !/\ssrc=/.test(a));
  assert.deepEqual(inline, [` nonce="${nonce}"`, ` nonce="${nonce}"`], 'the start of Mermaid and the helper carry the nonce');
  assert.notEqual(scriptSrc(ctx.visDoc('mermaid', 'graph TD; A-->B', 'v1'))[0], src[0], 'each page has a nonce of its own');
  // A page the person lets run runs its own code, as they chose.
  for (const kind of ['html', 'svg']) {
    const page = scriptSrc(ctx.visDoc(kind, '<p>x</p>', 'v2', true));
    assert.ok(page.includes("'unsafe-inline'") && !page.some(x => x.startsWith("'nonce-")), kind + ': ' + page.join(' '));
  }
});

test('each hash matches the cached file', async t => {
  const H = hashes(), dir = path.join(os.tmpdir(), 'sleutel-ui-cdn');
  for (const [url, hash] of Object.entries(H)) await t.test(url, st => {
    const file = path.join(dir, encodeURIComponent(url));
    if (!fs.existsSync(file)) return st.skip('not kept in ' + dir);
    assert.equal(sha384(fs.readFileSync(file)), hash);
  });
});
