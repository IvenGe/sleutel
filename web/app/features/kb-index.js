// Finding the passages of project files that fit a question: the files cut into passages, an index of the words of each
// file, and a search (BM25) that scores only the passages holding a word of the question. Pure, it imports nothing, so
// that it is tested without a page (test/unit/kb-index.test.js).
// The words of a text as the search counts them: lower case, without accents, without the most common words of Dutch,
// English, French and German, and a long word without the ending of a plural, so that 'tables' finds 'table'.
export const KB_STOP = new Set('de het een en van in op te dat die is zijn voor met als aan er niet om ook maar bij of uit dan nog wel naar door over tot je ik we wij u hij zij ze wat hoe wie waar welke kan moet heeft hebben was worden wordt the a an and of to in is are for on with as at by be or this that it from not what how who which can le la les et des du un une est pour dans que qui sur pas der die das und ist nicht'.split(' '));
export const kbTokens = t => (t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]{2,}/gu) || []).filter(w => !KB_STOP.has(w)).map(w => w.length > 5 ? w.replace(/(en|es|s|e)$/, '') : w);
// The passages of a text: its paragraphs, joined up to about 1,400 characters, and a longer one cut after a sentence.
export function kbChunks(text) {
  const out = [], paras = text.replace(/\r/g, '').split(/\n\s*\n/); let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let p of paras) {
    while (p.length > 1600) { const cut = p.lastIndexOf('. ', 1400); const at = cut > 600 ? cut + 1 : 1400; if (cur) push(); out.push(p.slice(0, at).trim()); p = p.slice(at); }
    if (cur.length + p.length > 1400) push();
    cur += (cur ? '\n\n' : '') + p;
  }
  push(); return out;
}
// The index of one file: its passages with the count of each word (tf) and their length in words, as the search scores
// them; for each word the numbers of the passages that hold it (posts), so that a question reaches only those; the sum
// of the lengths; and the text it was made of (of), by which features/kb.js sees that a file under the same id now has
// another text and makes its index anew.
export function indexDoc(doc) {
  const parts = kbChunks(doc.text).map((text, k) => { const tf = new Map(); const toks = kbTokens(text); toks.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); return { text, part: k + 1, tf, len: toks.length || 1, name: doc.name }; });
  const posts = new Map();
  parts.forEach((p, k) => { for (const w of p.tf.keys()) { const l = posts.get(w); if (l) l.push(k); else posts.set(w, [k]); } });
  return { of: doc.text, parts, posts, len: parts.reduce((n, p) => n + p.len, 0) };
}
// How many passages the last search scored (for the tests).
let scored = 0;
export const lastScored = () => scored;
// The passages of these indexes that fit question q best, at most max of them and budget characters together. A word of
// the question that no passage holds counts for nothing, so it is left out; of a long question (a pasted text) only the
// words found in the fewest passages are kept, at most words of them (the first of the question where passages are as
// many), in the order of the question, as they tell most which passages fit. Only the passages that hold one of those
// words are scored, in the order of the files and their passages, with BM25 as before (N and the mean length over all
// passages), and sorted alike: with no more words than that, the picks are those of the search before the index.
export function kbSearch(indexes, q, { budget = 10000, max = 8, words = 60 } = {}) {
  scored = 0;
  const N = indexes.reduce((n, x) => n + x.parts.length, 0);
  let qt = [...new Set(kbTokens(q))];
  if (!N || !qt.length) return [];
  const df = new Map();
  for (const w of qt) { let n = 0; for (const x of indexes) { const l = x.posts.get(w); if (l) n += l.length; } if (n) df.set(w, n); }
  qt = qt.filter(w => df.has(w));
  if (qt.length > words) {
    const keep = new Set(qt.map((w, i) => [w, i]).sort((a, b) => df.get(a[0]) - df.get(b[0]) || a[1] - b[1]).slice(0, words).map(([w]) => w));
    qt = qt.filter(w => keep.has(w));
  }
  if (!qt.length) return [];
  const avg = indexes.reduce((n, x) => n + x.len, 0) / N, found = [];
  for (const x of indexes) {
    const hit = new Uint8Array(x.parts.length);
    for (const w of qt) for (const k of x.posts.get(w) || []) hit[k] = 1;
    for (let k = 0; k < hit.length; k++) if (hit[k]) found.push(x.parts[k]);
  }
  scored = found.length;
  const ranked = found.map(p => ({ p, score: qt.reduce((s, w) => { const f = p.tf.get(w) || 0; if (!f) return s; const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5)); return s + idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * p.len / avg)); }, 0) })).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  const pick = []; let used = 0;
  for (const x of ranked) { if (pick.length >= max || used + x.p.text.length > budget) continue; pick.push(x.p); used += x.p.text.length; }
  return pick;
}
