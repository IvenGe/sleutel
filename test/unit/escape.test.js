'use strict';
// Text in and out of the files made from a reply (web/app/files/escape.js), checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'escape.js')));

test('unesc: the entities a model writes become their characters', async () => {
  const { unesc } = await load();
  assert.strictEqual(unesc('5&nbsp;km &mdash; 10&euro; &copy; 2026'), '5\u00A0km \u2014 10€ © 2026');
  assert.strictEqual(unesc('&rarr; &larr; &hArr; &hellip; &ndash; &trade; &times; &deg; &frac12; &laquo;a&raquo;'), '→ ← ⇔ … \u2013 ™ \u00D7 ° ½ «a»');
  assert.strictEqual(unesc('&check; &cross; &starf; &apos;s'), '✓ ✗ ★ \'s');
});

test('unesc: the five that Markdown escapes come back as before', async () => {
  const { unesc } = await load();
  assert.strictEqual(unesc('&lt;tag&gt; &quot;q&quot; &#39;s&#39; AT&amp;T'), '<tag> "q" \'s\' AT&T');
});

test('unesc: the named entities of HTML 4 at the ends of each run of the list, Greek with its gap after Rho', async () => {
  const { unesc } = await load();
  const at = { nbsp: 160, iquest: 191, Agrave: 192, szlig: 223, agrave: 224, yuml: 255, Alpha: 913, Rho: 929, Sigma: 931, Omega: 937, alpha: 945, sigmaf: 962, omega: 969,
    larr: 8592, harr: 8596, lArr: 8656, hArr: 8660, lceil: 8968, rfloor: 8971, ndash: 8211, mdash: 8212, lsquo: 8216, sbquo: 8218, ldquo: 8220, bdquo: 8222, dagger: 8224, bull: 8226,
    zwnj: 8204, rlm: 8207, part: 8706, exist: 8707, nabla: 8711, notin: 8713, and: 8743, int: 8747, sub: 8834, nsub: 8836, sube: 8838, supe: 8839, lang: 10216, rang: 10217 };
  for (const [name, c] of Object.entries(at)) assert.strictEqual(unesc(`&${name};`), String.fromCodePoint(c), name);
});

test('unesc: numbered entities in decimal and hexadecimal; a number that is no character stays as written', async () => {
  const { unesc } = await load();
  assert.strictEqual(unesc('&#8594; &#x2192; &#X2192; &#x1F680; &#128640; &#160;'), '→ → → \u{1F680} \u{1F680} \u00A0');
  for (const t of ['&#0;', '&#xD800;', '&#x110000;', '&#12345678;', '&#x;', '&#;']) assert.strictEqual(unesc(t), t);
});

test('unesc: one pass, so that an escaped entity stays an entity; an unknown name and a bare & stay as written', async () => {
  const { unesc } = await load();
  assert.strictEqual(unesc('&amp;lt; &amp;nbsp; &amp;amp;'), '&lt; &nbsp; &amp;');
  for (const t of ['AT&T', 'a & b', '&foo;', '&nbsp', '&;', '&#nbsp;']) assert.strictEqual(unesc(t), t);
  assert.strictEqual(unesc(42), '42');
});

test('xesc: text for the XML of a Word or Excel file, with the XML characters escaped and the characters XML cannot hold left out', async () => {
  const { xesc } = await load();
  assert.strictEqual(xesc('a < b & "c" > d'), 'a &lt; b &amp; &quot;c&quot; &gt; d');
  assert.strictEqual(xesc('bell\u0007 tab\t line\n return\r \uFFFE\uFFFF end'), 'bell tab\t line\n return\r  end');
  assert.strictEqual(xesc(42), '42');
});
