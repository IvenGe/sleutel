// What the privacy mask reads in an answer of the local model (its list of names, in every shape it gives one), and
// where a name stands in a text however the text writes it. No imports and no page: test/unit/mask-names.test.js runs it.

// The answer without the thinking a model may do first: what it thinks is no answer, also when it was cut off there.
const thoughtOut = answer => String(answer || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, ' ');
// An item that says there is nothing to list ('- None', '1. No names'): no name.
const NONE = /^(?:none(?: found)?|nothing(?: found)?|n\/a|-+|no (?:other )?(?:personal )?names?(?: (?:found|in (?:the|this) text))?)\.?$/i;
const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '/': '/' };
const text1 = x => typeof x === 'string' ? x : undefined;
// The name an item of a list gives: the item itself, the first text of a list in it, or the name, value, text or entity
// of an object (else its first text), as models that add the kind of each name write it.
const nameOf = x => typeof x === 'string' ? x : Array.isArray(x) ? x.find(text1)
  : x && typeof x === 'object' ? [x.name, x.value, x.text, x.entity, ...Object.values(x)].find(text1) : undefined;

// The [...] of an answer that starts at i, as JSON: a text in single quotes, as Python writes one, becomes one in double
// quotes, and a comma right before a closing bracket goes. Gives the JSON; whether the answer ended inside it (cut),
// and then where each complete item of the outer list ended in the JSON, the brackets still open, and whether it ended
// inside a text; and where in the answer it ended. A quote is a single one only where a value starts: the apostrophe of
// "it's" is none.
function bracketAt(s, i) {
  let out = '', str = null, quote = '', prev = '';
  const open = [], ends = [];
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (str !== null) {
      if (c === '\\' && j + 1 < s.length) { const n = s[++j]; if (n === 'u' && /^[0-9a-f]{4}$/i.test(s.slice(j + 1, j + 5))) { str += String.fromCharCode(parseInt(s.slice(j + 1, j + 5), 16)); j += 4; } else str += ESC[n] || n; continue; }
      if (c === quote) { out += JSON.stringify(str); str = null; prev = '"'; continue; }
      str += c; continue;
    }
    if (c === '"' || (c === "'" && '[{,:'.includes(prev))) { str = ''; quote = c; continue; }
    if (c === '[' || c === '{') { open.push(c === '[' ? ']' : '}'); out += c; prev = c; continue; }
    if (c === ']' || c === '}') {
      out = out.replace(/,\s*$/, '') + c; open.pop(); prev = c;
      if (!open.length) return { json: out, cut: false, end: j };
      continue;
    }
    if (c === ',' && open.length === 1) ends.push(out.length);
    out += c; if (!/\s/.test(c)) prev = c;
  }
  return { json: out, cut: true, ends, open, inText: str !== null, end: s.length };
}
const parsed = json => { try { return { value: JSON.parse(json) }; } catch { return null; } };
// What a [...] holds: its value as JSON, or for one cut off at the end of the answer the list of its complete items.
function valueOf(b) {
  if (!b.cut) return parsed(b.json);
  const closed = !b.inText && parsed(b.json.replace(/,\s*$/, '') + b.open.slice().reverse().join(''));
  if (closed) return closed;
  for (let k = b.ends.length - 1; k >= 0; k--) { const got = parsed(b.json.slice(0, b.ends[k]) + ']'); if (got) return got; }
  return { value: [] };
}

// The names in an answer of the local model, after any thinking: { names, cut, loose }, or null when it holds no list.
// It reads every [...] in it: a JSON array of strings, as asked; one in single quotes; one of objects (the name, value,
// text or entity of each); one cut off at the end of the answer, of which the complete items count (cut); and one of
// words without quotes. A model may add a word of explanation with another list in it: the names of every list count.
// Without a [...] it reads the lines of a bulleted or numbered list, leaving out one that says there are none. A list
// that is not an array of strings (in double or single quotes) is loose: it may be a list of something else
// (namesFrom: no answer when nothing of it stands in the text).
export function listIn(answer) {
  const said = thoughtOut(answer);
  let names = null, cut = false, loose = false;
  const add = (list, isLoose) => { names = [...(names || []), ...list]; if (isLoose) loose = true; };
  for (let i = said.indexOf('['); i >= 0; ) {
    const b = bracketAt(said, i), seg = said.slice(i, b.end + 1), bare = !/["'{}]/.test(seg);
    const got = b.cut && bare ? null : valueOf(b);
    if (got && Array.isArray(got.value)) {
      const strict = got.value.every(x => typeof x === 'string'), list = got.value.map(nameOf).filter(x => typeof x === 'string' && !NONE.test(x.trim()));
      // a list of numbers or of empty objects names nothing: it is no list of names
      if (strict || list.length || b.cut) { add(list, !strict); if (b.cut) cut = true; }
    } else if (bare) {
      // words without quotes; of one cut off, the last may be part of a word
      const words = seg.replace(/^\[|\]$/g, '').split(/[,;\n]/).map(x => x.trim()), list = (b.cut ? words.slice(0, -1) : words).filter(x => x && !NONE.test(x));
      if (list.length || b.cut) { add(list, true); if (b.cut) cut = true; }
    } else {
      const list = [...seg.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g)].map(q => q[1] !== undefined ? q[1] : q[2]).filter(x => x && !NONE.test(x));
      if (list.length) add(list, true);
    }
    i = said.indexOf('[', b.end + 1);
  }
  if (!names) {
    const items = [...said.matchAll(/^[ \t]*(?:[-*•+]|\d+[.)])[ \t]+(.+?)[ \t]*$/gm)]
      // '**Sofie Janssens** – a person': the name without its markup and what is said of it after a dash
      .map(x => x[1].replace(/[*_`]+/g, '').split(/\s+[-–—]\s+/)[0].replace(/^["'“‘]+|["'”’,;]+$/g, '').trim())
      .filter(x => x && !NONE.test(x));
    if (items.length) add(items, true);
  }
  return names && { names, cut, loose };
}

// An answer in words that says there are no names, as small models give in place of []. Not one that refuses, and not
// one with a list in it that could not be read (cut off, or a list of other things): those are no answer.
export function saysNone(answer) {
  const s = thoughtOut(answer).trim();
  if (s.length > 300 || /[[\]{}]/.test(s) || /\b(sorry|cannot|can't|unable|won't|refuse|not able)\b/i.test(s)) return false;
  return /^\W*(none|nothing|no names?)\W*$/i.test(s)
    || (/\b(no|none|not any|zero)\b/i.test(s) && /\b(names?|personal|persons?|people|organi[sz]ations?|compan(y|ies)|addresses|usernames)\b/i.test(s));
}
// The names an answer in words gives all the same ('The names are: Sofie Janssens. There are no other names.'): its
// phrases of two or more capitalised words. A single capitalised word is left out: it is too often the word a sentence
// or a quote starts with ('There', 'The'), which the mask would then hide everywhere.
const PHRASE = /(?<![\p{L}\p{N}])\p{Lu}\p{Ll}[\p{L}'’-]*(?:[ \t]+(?:(?:van|de|der|den|von|du|la|le|di|da|ten|ter|op)[ \t]+)*\p{Lu}\p{Ll}[\p{L}'’-]*)+/gu;
export const phrasesIn = answer => [...new Set([...thoughtOut(answer).matchAll(PHRASE)].map(m => m[0]))];

// A text without the marks on its letters ('Zoë' as 'Zoe'), with the letters that have no such mark written out
// ('Weiß' as 'Weiss', 'Łukasz' as 'Lukasz'), and where each of its characters stands in the text itself.
const FOLD = { ß: 'ss', ẞ: 'SS', ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ı: 'i' };
const MARK = /\p{M}/u;
const foldChar = c => c < '\x80' ? c : [...c.normalize('NFD')].filter(x => !MARK.test(x)).map(x => FOLD[x] || x).join('');
const fold = s => [...s].map(foldChar).join('');
// The local model's answer about one text is read name by name against that text: the last text folded is kept.
let last = { text: null };
function folded(text) {
  if (last.text === text) return last;
  let bare = ''; const at = [];
  if (/^[\x00-\x7f]*$/.test(text)) return (last = { text, bare: text, at: null });
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i)), f = foldChar(c);
    bare += f; for (let k = 0; k < f.length; k++) at.push(i);
    i += c.length;
  }
  at.push(text.length);
  return (last = { text, bare, at });
}
// Where the text writes a name otherwise than the local model gave it: its letters and digits in the same order, with at
// most three other characters between them (an underscore, a dash, a dot, a soft hyphen, a curly apostrophe, a hyphen
// at the end of a line), as a whole word, in any case, and with or without the marks on its letters ('Zoe' for 'Zoë',
// 'Weiss' for 'Weiß'). Each is kept as the text writes it, so that the mask finds it there.
export function writtenAs(text, name) {
  const chars = [...fold(String(name))].filter(c => /[\p{L}\p{N}]/u.test(c));
  if (chars.length < 2) return [];
  const { bare, at } = folded(String(text));
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${chars.join('[^\\p{L}\\p{N}]{0,3}')}(?![\\p{L}\\p{N}])`, 'giu');
  return [...new Set([...bare.matchAll(re)].map(m => at ? text.slice(at[m.index], at[m.index + m[0].length]) : m[0]))];
}

// The forms of a company (Acme NV, Acme Ltd): a word of a name, never the name of someone.
const FORMS = new Set(['bv', 'nv', 'bvba', 'commv', 'vzw', 'vof', 'srl', 'sa', 'sprl', 'sarl', 'sas', 'gmbh', 'ag', 'kg', 'ug', 'ltd', 'llc', 'inc',
  'plc', 'corp', 'co', 'spa', 'oy', 'ab', 'as', 'holding', 'group', 'company']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The surnames that stand alone in the text next to a full name the local model found ('Sofie Janssens moved in.
// Janssens has a dog.'), when it did not list them itself: the last word of a name of two or more words, as the text
// writes it where it stands as a whole word outside that name, capitalised and of three letters or more. Not a company
// form, and not one that is listed already.
export function alsoSurnames(found, text) {
  const have = new Set(found.map(n => n.toLowerCase())), out = [];
  for (const name of found) {
    const words = name.trim().split(/\s+/), lastWord = words[words.length - 1];
    if (words.length < 2 || lastWord.length < 3 || FORMS.has(lastWord.toLowerCase()) || have.has(lastWord.toLowerCase())) continue;
    const rest = String(text).replace(new RegExp(words.map(esc).join('\\s+'), 'giu'), ' ');
    const as = [...rest.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(lastWord)}(?![\\p{L}\\p{N}])`, 'giu'))].map(m => m[0]).find(w => /^\p{Lu}\p{Ll}{2,}$/u.test(w));
    if (as) { out.push(as); have.add(as.toLowerCase()); }
  }
  return out;
}
