'use strict';
// Searching the files of a project (web/app/features/kb-index.js): a question gets the passages it got before there was
// an index, a long question keeps its rarest words, and only the passages that hold a word of the question are scored.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'features', 'kb-index.js');
const load = () => import(pathToFileURL(FILE));

// The search of features/kb.js as it was before kb-index.js, word for word: every passage scored for every word of the
// question. Each call gives a search with an index of its own.
function old() {
  const KB_STOP = new Set('de het een en van in op te dat die is zijn voor met als aan er niet om ook maar bij of uit dan nog wel naar door over tot je ik we wij u hij zij ze wat hoe wie waar welke kan moet heeft hebben was worden wordt the a an and of to in is are for on with as at by be or this that it from not what how who which can le la les et des du un une est pour dans que qui sur pas der die das und ist nicht'.split(' '));
  const kbTokens = t => (t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]{2,}/gu) || []).filter(w => !KB_STOP.has(w)).map(w => w.length > 5 ? w.replace(/(en|es|s|e)$/, '') : w);
  function kbChunks(text) {
    const out = [], paras = text.replace(/\r/g, '').split(/\n\s*\n/); let cur = '';
    const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
    for (let p of paras) {
      while (p.length > 1600) { const cut = p.lastIndexOf('. ', 1400); const at = cut > 600 ? cut + 1 : 1400; if (cur) push(); out.push(p.slice(0, at).trim()); p = p.slice(at); }
      if (cur.length + p.length > 1400) push();
      cur += (cur ? '\n\n' : '') + p;
    }
    push(); return out;
  }
  const kbIndex = new Map();   // file id -> its passages with word counts
  function kbIndexed(doc) {
    if (kbIndex.has(doc.id)) return kbIndex.get(doc.id);
    const parts = kbChunks(doc.text).map((text, k) => { const tf = new Map(); const toks = kbTokens(text); toks.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); return { text, part: k + 1, tf, len: toks.length || 1, name: doc.name }; });
    kbIndex.set(doc.id, parts); return parts;
  }
  function kbSearch(docs, q, budget = 10000, max = 8) {
    const parts = docs.flatMap(kbIndexed), qt = [...new Set(kbTokens(q))];
    if (!parts.length || !qt.length) return [];
    const N = parts.length, avg = parts.reduce((n, p) => n + p.len, 0) / N, df = new Map(qt.map(w => [w, parts.filter(p => p.tf.has(w)).length]));
    const scored = parts.map(p => ({ p, score: qt.reduce((s, w) => { const f = p.tf.get(w) || 0; if (!f) return s; const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5)); return s + idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * p.len / avg)); }, 0) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
    const pick = []; let used = 0;
    for (const x of scored) { if (pick.length >= max || used + x.p.text.length > budget) continue; pick.push(x.p); used += x.p.text.length; }
    return pick;
  }
  return { KB_STOP, kbTokens, kbChunks, kbIndexed, kbSearch };
}

// Numbers that are the same on every run (mulberry32).
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SYL = ['ka', 'lo', 'mi', 'tor', 'ven', 'sa', 'ru', 'pel', 'dan', 'qui', 'zo', 'bri', 'fen', 'gar', 'hul', 'nix', 'op', 'wex', 'yul', 'cra'];
// Words that are their own word for the search (no stop word, nothing cut from the end), so that a question made of
// them is read as the same words again; n of them, each once.
function vocabulary(rand, n, { kbTokens }) {
  const out = new Set();
  while (out.size < n) {
    let w = ''; const k = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < k; i++) w += SYL[Math.floor(rand() * SYL.length)];
    const t = kbTokens(w);
    if (t.length === 1 && t[0] === w) out.add(w);
  }
  return [...out];
}
// The text of files made of those words, some far more often than others (as in a real text), in paragraphs of 720 to
// 1,350 characters: each paragraph is one passage. With variants the words are also written with capitals, accents and
// the endings the search cuts off, and between them stand stop words and numbers.
function files(rand, vocab, counts, { variants = false, size = [720, 1350] } = {}) {
  const word = () => {
    const w = vocab[Math.floor(vocab.length * rand() ** 3)];
    if (!variants) return w;
    const r = rand();
    return r < 0.05 ? w[0].toUpperCase() + w.slice(1) : r < 0.08 ? w.replace('e', 'é') : r < 0.12 ? w + 'es' : r < 0.15 ? w + 's' : r < 0.2 ? ['the', 'de', 'und', 'what', 'les'][Math.floor(rand() * 5)] : r < 0.22 ? String(Math.floor(rand() * 2000)) : w;
  };
  return counts.map((n, f) => {
    const paras = [];
    for (let k = 0; k < n; k++) {
      const goal = size[0] + Math.floor(rand() * (size[1] - size[0]));
      let p = '';
      while (p.length < goal) { const s = Array.from({ length: 6 + Math.floor(rand() * 10) }, word).join(' '); p += (p ? ' ' : '') + s[0].toUpperCase() + s.slice(1) + '.'; }
      paras.push(p.slice(0, size[1]));
    }
    return { id: 'f' + f, name: `file-${f}.txt`, text: paras.join(variants && f === 1 ? '\r\n\r\n' : '\n\n') };
  });
}
const view = picks => picks.map(p => [p.name, p.part, p.text]);

test('the same passages as before for queries of up to 60 words found in the files', async () => {
  const { KB_STOP, kbTokens, kbChunks, indexDoc, kbSearch } = await load(), was = old(), rand = seeded(20261230);
  // What moved from features/kb.js is the same.
  assert.deepStrictEqual([...KB_STOP], [...was.KB_STOP]);
  const odd = 'Één   café, CAFÉS and déjà-vu 42x\r\n\r\nA paragraph. '.repeat(3) + 'Long. '.repeat(400) + '\n\n' + 'x'.repeat(3000);
  assert.deepStrictEqual(kbTokens(odd), was.kbTokens(odd));
  assert.deepStrictEqual(kbChunks(odd), was.kbChunks(odd));
  const vocab = vocabulary(rand, 1500, was), docs = files(rand, vocab, [150, 130, 120], { variants: true });
  const indexes = docs.map(indexDoc);
  assert.strictEqual(indexes.reduce((n, x) => n + x.parts.length, 0), 400);
  assert.deepStrictEqual(indexes.map(x => x.parts.map(p => [p.text, p.part, p.len, p.name, [...p.tf]])), docs.map(d => was.kbIndexed(d).map(p => [p.text, p.part, p.len, p.name, [...p.tf]])), 'the passages as kbIndexed made them');
  const used = [...new Set(docs.flatMap(d => d.text.split(/[\s.]+/).filter(Boolean)))];
  for (let q = 0; q < 200; q++) {
    const n = 1 + Math.floor(rand() * 60);
    const words = Array.from({ length: n }, () => used[Math.floor(rand() * used.length)]);
    // Words that are in no file, and stop words, do not count among the 60.
    for (let j = Math.floor(rand() * 4); j > 0; j--) words.splice(Math.floor(rand() * words.length), 0, ['zzqx', 'Nowhere', 'the', 'de'][j - 1]);
    const question = words.join(rand() < 0.5 ? ' ' : ', ') + (rand() < 0.3 ? '?' : '');
    assert.ok(new Set(kbTokens(question).filter(w => indexes.some(x => x.posts.has(w)))).size <= 60);
    assert.deepStrictEqual(view(kbSearch(indexes, question)), view(was.kbSearch(docs, question)), `question ${q}: ${question.slice(0, 80)}`);
  }
  // Another budget and number of passages, as the defaults of before.
  const q = used.slice(0, 40).join(' ');
  assert.deepStrictEqual(view(kbSearch(indexes, q, { budget: 3000, max: 3 })), view(was.kbSearch(docs, q, 3000, 3)));
  assert.deepStrictEqual(kbSearch(indexes, 'zzqx the'), []);
  assert.deepStrictEqual(kbSearch([], q), []);
});

test('a query of 2,000 words keeps its 60 rarest words found in the files and answers within 50 ms (the median of five searches) once the files are indexed', async t => {
  const { indexDoc, kbSearch, lastScored } = await load(), was = old(), rand = seeded(7);
  const vocab = vocabulary(rand, 6000, was), docs = files(rand, vocab, [1000, 1000, 1000], { size: [800, 1200] });
  const mb = docs.reduce((n, d) => n + d.text.length, 0) / 1e6;
  assert.ok(mb > 2.9, `the files hold ${mb.toFixed(2)} MB`);
  let at = performance.now();
  const indexes = docs.map(indexDoc);
  const indexMs = performance.now() - at;
  const question = [...vocab].sort(() => rand() - 0.5).slice(0, 2000).join(' ');
  const times = [];
  let picks;
  for (let i = 0; i < 5; i++) { at = performance.now(); picks = kbSearch(indexes, question); times.push(performance.now() - at); }
  const median = times.sort((a, b) => a - b)[2];
  t.diagnostic(`indexing ${mb.toFixed(2)} MB in ${indexes.reduce((n, x) => n + x.parts.length, 0)} passages: ${indexMs.toFixed(0)} ms; a search of 2,000 words: ${times.map(x => x.toFixed(1)).join(', ')} ms`);
  assert.ok(median < 50, `the median search took ${median.toFixed(1)} ms`);
  // The 60 words in the fewest passages, the first of them where passages are as many, in the order of the question;
  // the passages they give are those the search of before gives for those 60 words.
  const parts = docs.flatMap(was.kbIndexed), words = question.split(' ');
  const df = new Map(words.map(w => [w, parts.filter(p => p.tf.has(w)).length]));
  const found = words.filter(w => df.get(w) > 0);
  assert.ok(found.length > 1500, `${found.length} of the words are in the files`);
  const rare = new Set(found.map((w, i) => [w, i]).sort((a, b) => df.get(a[0]) - df.get(b[0]) || a[1] - b[1]).slice(0, 60).map(x => x[0]));
  const kept = found.filter(w => rare.has(w));
  assert.ok(picks.length > 0);
  assert.deepStrictEqual(view(picks), view(was.kbSearch(docs, kept.join(' '))));
  assert.strictEqual(lastScored(), parts.filter(p => kept.some(w => p.tf.has(w))).length, 'only the passages that hold one of the 60');
  assert.ok(lastScored() < parts.length / 2, `${lastScored()} of ${parts.length} passages scored`);
});

test('only passages that hold a word of the query are scored', async () => {
  const { indexDoc, kbSearch, lastScored } = await load();
  const para = words => words + ' ' + 'filler text here. '.repeat(50);
  const textA = [para('alpha one'), para('beta two'), para('gamma'), para('alpha beta')].join('\n\n');
  const a = indexDoc({ id: 'a', name: 'a.txt', text: textA });
  const b = indexDoc({ id: 'b', name: 'b.txt', text: [para('beta again'), para('delta')].join('\n\n') });
  assert.deepStrictEqual([a.parts.length, b.parts.length], [4, 2]);
  assert.deepStrictEqual(a.posts.get('alpha'), [0, 3]);
  assert.deepStrictEqual([a.posts.get('beta'), b.posts.get('beta')], [[1, 3], [0]]);
  assert.strictEqual(a.of, textA, 'the text it was made of');
  assert.strictEqual(a.len, a.parts.reduce((n, p) => n + p.len, 0));
  const picks = kbSearch([a, b], 'Alpha and beta?');
  assert.strictEqual(lastScored(), 4, 'alpha is in two passages, beta in three, one of them holds both');
  assert.deepStrictEqual(picks.map(p => [p.name, p.part]).slice(0, 1), [['a.txt', 4]], 'the passage with both words first');
  assert.deepStrictEqual(picks.map(p => p.name + p.part).sort(), ['a.txt1', 'a.txt2', 'a.txt4', 'b.txt1']);
  assert.deepStrictEqual(kbSearch([a, b], 'nowhere words'), []);
  assert.strictEqual(lastScored(), 0);
  kbSearch([a, b], 'delta');
  assert.strictEqual(lastScored(), 1);
});

test('a file whose text changed under the same id is indexed anew', async () => {
  // features/kb.js keeps one index per file id and makes it anew when the text of the file is not the text it was
  // made of (idx.of): another copy of the file (from a restore, or from another device) under the same id.
  const { indexDoc, kbSearch } = await load();
  const filler = ' The parties agree to the terms below and keep them in force.'.repeat(30);
  const before = { id: 'same', name: 'contract.txt', text: 'Signed for the buyer by Alice.' + filler };
  const after = { ...before, text: 'Signed for the seller by Bruno.' + filler };
  const idx = indexDoc(before);
  assert.strictEqual(idx.of, before.text);
  assert.ok(idx.of === [...before.text].join(''), 'the same text, also in another string, keeps the index');
  assert.notStrictEqual(idx.of, after.text, 'another text: made anew');
  assert.deepStrictEqual(kbSearch([idx], 'Bruno seller'), [], 'the index of before does not know the new text');
  const again = indexDoc(after);
  assert.match(kbSearch([again], 'Bruno seller')[0].text, /seller by Bruno/);
  assert.deepStrictEqual(kbSearch([again], 'Alice'), []);
});

test('the module imports nothing', () => {
  // Pure, so that it can be tested here and later run where the page is not (a worker).
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*import\b/m);
  assert.doesNotMatch(src, /\bimport\s*\(/);
  assert.match(src.split('\n')[0], /^\/\/ /, 'it starts with a line that says what it is for');
});
