// What the privacy mask asks the local model and reads in its answer (its list of names, in every shape it gives one),
// and where a name stands in a text however the text writes it. No imports and no page: test/unit/mask-names.test.js runs it.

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
// "it's" is none. One ends a text in single quotes only before a comma, a closing bracket, a colon, a semicolon,
// another quote or the end of the answer (and in a tuple before its closing bracket): the apostrophe in a name
// (D'Hondt, O'Brien) ends nothing, and texts with no comma between them ('Sofie Janssens' 'Tom Maes') stay two, which
// is no list (listIn reads their texts, and holds the rest). A tuple of texts, as Python writes a name with its kind
// ('Sofie Janssens', 'person'), is a list in the list.
const ENDS_QUOTE = /\s*(?:[,\]}:;'"]|$)/y, ENDS_TUPLE = /\s*\)/y;
const endsQuote = (s, j, tuple) => { ENDS_QUOTE.lastIndex = j; if (ENDS_QUOTE.test(s)) return true; ENDS_TUPLE.lastIndex = j; return tuple && ENDS_TUPLE.test(s); };
const TUPLE = /\(\s*['"]/y;
function bracketAt(s, i) {
  let out = '', str = null, quote = '', prev = '';
  const open = [], ends = [];
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (str !== null) {
      if (c === '\\' && j + 1 < s.length) { const n = s[++j]; if (n === 'u' && /^[0-9a-f]{4}$/i.test(s.slice(j + 1, j + 5))) { str += String.fromCharCode(parseInt(s.slice(j + 1, j + 5), 16)); j += 4; } else str += ESC[n] || n; continue; }
      if (c === quote && (quote === '"' || endsQuote(s, j + 1, open[open.length - 1] === ')'))) { out += JSON.stringify(str); str = null; prev = '"'; continue; }
      str += c; continue;
    }
    if (c === '"' || (c === "'" && '[{(,:'.includes(prev))) { str = ''; quote = c; continue; }
    TUPLE.lastIndex = j;
    if (c === '(' && TUPLE.test(s)) { open.push(')'); out += '['; prev = c; continue; }
    if (c === ')' && open[open.length - 1] === ')') { out = out.replace(/,\s*$/, '') + ']'; open.pop(); prev = c; continue; }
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
  const closed = !b.inText && parsed(b.json.replace(/,\s*$/, '') + b.open.slice().reverse().map(c => c === ')' ? ']' : c).join(''));
  if (closed) return closed;
  for (let k = b.ends.length - 1; k >= 0; k--) { const got = parsed(b.json.slice(0, b.ends[k]) + ']'); if (got) return got; }
  return { value: [] };
}

// What the local model is asked when it reads a text for names (features/mask.js namesFrom).
export const NAMES_PROMPT = 'List the personal names, company and organisation names, street addresses and usernames that appear in the text. Reply with a JSON array of strings, nothing else. Reply [] when there are none. Do not list common words, places, products or technologies. List every form in which a name appears, also a first name or surname on its own.';

// A list that says it is not all of it: '...', '…', 'etc.', 'and 2 more', 'and two more', 'plus 3 others', '(+2 more)',
// 'and others', a comment, or the model saying that it will not give the rest ('I cannot list the other people'). Looked
// for outside the texts in quotes, so that a name or an address with such a mark in it does not count. An item that is
// only such a mark ('...', 'etc.') is no name, and one that ends in one ('Els Pe...') is a name left unfinished. Of a
// [...] such a mark counts in it, right after it ('["Sofie Janssens"] etc.') and in a note after it ('Other people in
// the text: Els Peeters, Jan De Smet, etc.', 'there are more ...'); not in a sentence of that note about the kinds the
// request said not to list ('I did not list places, products, etc.'), and not in words before the first list ('Here are
// the names...'). 'and 2 more' or 'and others' counts anywhere. Of a bulleted or numbered list it counts anywhere.
const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'(?=\s*[,\]}:])/g;
const ELIDE = /^(?:\.{2,}|…|etc\.?)$/i, UNFINISHED = /(?:\.{3}|…)$/;
const AND_MORE = /(?:\b(?:and|plus)|\+)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|many|some|several|a few)?\s*(?:more|others?)\b/i;
const MORE = new RegExp(`\\.{3}|…|\\betc\\b|${AND_MORE.source}|\\/\\/|\\/\\*`, 'i');
const MORE_AFTER = /^\s*,?\s*(?:\.{3}|…|etc\b|\/\/|\/\*)/i;
const NOT_LISTED = /\b(?:not|no|never|left out|leave out|leaving out|excluded?|excluding|skipped|omitted|ignored)\b[^.!?\n]*\b(?:common words|places?|cit(?:y|ies)|towns?|countr(?:y|ies)|locations?|products?|brands?|technolog(?:y|ies)|tools?|languages?|dates?|days?|months?)\b/i;
const noteMore = t => t.split(/(?<=[.!?…])\s+|\n+/).some(x => MORE.test(x) && !NOT_LISTED.test(x));
const REFUSAL = /\b(?:cannot|can ?not|can['’]t|unable to|won['’]t|will not|not able to|not allowed to|refuse to)\s+(?:\w+\s+){0,2}?(?:list|share|provide|give|help|assist|disclose|identify|extract|name|reveal|comply|output|process|do (?:that|this))\b|\brefuse\b/i;
// 'I cannot identify any (other) names' says that there are none, not that the model will not say them: no refusal.
// Only of names: 'any individuals', 'any people', 'any of them' is how a model refuses to say who someone is. And not
// with a word of why it would not: sorry, privacy, a policy, its guidelines, ethics, consent, 'as an AI language model'
// ('Sorry, I can't identify any people, for privacy reasons.', 'Unable to identify any names due to policy restrictions.').
const FINDS_NONE = /\b(?:cannot|can ?not|can['’]t|unable to|not able to)\s+identify\s+any\s+(?:(?:other|more|further|personal|full)\s+)*names?\b/gi;
const SORRY = /\b(?:sorry|apologi[sz]e|afraid|privacy|private|sensitive|personally|confidential|polic(?:y|ies)|guidelines?|ethic(?:s|al|ally)?|allowed|permitted|appropriate|consent|ai|language model)\b|\bpersonal (?:data|information|details)\b/i;
const refuses = t => REFUSAL.test(SORRY.test(t) ? t : t.replace(FINDS_NONE, ' '));
// The sentences of the request that only say how to answer (all but its first): an answer about an empty list that
// says one of them back said back what it was asked, and is no answer that there are none. Back whole ('Reply [] when
// there are none.'), or a little changed in a sentence that bids as the request does, with four words of it in a row
// ('Reply [] when there are no names.', 'Reply with a JSON array of strings: []', 'Do not list common words.'). Words
// that only tell how it answered ('Here is a JSON array of strings: []', 'I did not list common words, places, products
// or technologies.') are an answer. The first sentence, which names the kinds of names, a model may well say back in an
// answer.
const wordsOf = t => String(t).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const ASKED = NAMES_PROMPT.slice(NAMES_PROMPT.indexOf('.') + 1).split(/(?<=\.)\s+/).map(x => wordsOf(x).join(' ')).filter(Boolean);
const grams = ws => ws.slice(3).map((_, k) => ws.slice(k, k + 4).join(' '));
const ASKED_GRAMS = new Set(ASKED.flatMap(a => grams(a.split(' '))));
const BIDS = /^\W*(?:reply|respond|answer|return|output|give|list|do not|don['’]t)\b/i;
const echoes = rest => {
  const r = rest.replace(/```[\w-]*/g, ' '), said = ` ${wordsOf(r).join(' ')} `;
  return ASKED.some(a => said.includes(` ${a} `)) || r.split(/(?<=[.!?:])\s+|\n+/).some(x => BIDS.test(x) && grams(wordsOf(x)).some(g => ASKED_GRAMS.has(g)));
};

// The names in an answer of the local model, after any thinking: { names, cut, loose }, or null when it holds no list.
// It reads every [...] in it: a JSON array of strings, as asked; one in single quotes; one of objects (the name, value,
// text or entity of each); one cut off at the end of the answer, of which the complete items count (cut); and one of
// words without quotes. A model may add a word of explanation with another list in it: the names of every list count.
// Without a [...] it reads the lines of a bulleted or numbered list, leaving out one that says there are none. A list
// that is not an array of strings (in double or single quotes) is loose: it may be a list of something else
// (namesFrom: no answer when nothing of it stands in the text, and not all of the names when a part of it does not).
// A list that says it is not all of it, or a [...] that is no list even with its quotes mended, is cut as well: its
// names count, but the text is not read to its end.
export function listIn(answer) {
  const said = thoughtOut(answer);
  let names = null, cut = false, loose = false, bullets = false, outside = '', inside = '', from = 0;
  // where the first list starts: what stands before it is no note on it ('Here are the names...')
  const lead = Math.max(0, said.indexOf('['));
  const after = [];
  const add = (list, isLoose) => { names = [...(names || []), ...list]; if (isLoose) loose = true; };
  for (let i = said.indexOf('['); i >= 0; ) {
    const b = bracketAt(said, i), seg = said.slice(i, b.end + 1), bare = !/["'{}]/.test(seg);
    const got = b.cut && bare ? null : valueOf(b);
    outside += said.slice(from, i) + ' '; inside += seg + ' '; from = b.end + 1; after.push(said.slice(b.end + 1, b.end + 41));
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
      if (list.length) { add(list, true); cut = true; }
    }
    i = said.indexOf('[', b.end + 1);
  }
  outside += said.slice(from);
  if (!names) {
    const items = [...said.matchAll(/^[ \t]*(?:[-*•+]|\d+[.)])[ \t]+(.+?)[ \t]*$/gm)]
      // '**Sofie Janssens** – a person': the name without its markup and what is said of it after a dash
      .map(x => x[1].replace(/[*_`]+/g, '').split(/\s+[-–—]\s+/)[0].replace(/^["'“‘]+|["'”’,;]+$/g, '').trim())
      // a line that says in a sentence that there are none ('- There are no names in this text.') names no one, and
      // one that ends in a colon is the heading of the lines under it ('- Names found:')
      .filter(x => x && !NONE.test(x) && !/:$/.test(x) && !(saysNone(x) && !phrasesIn(x).length));
    if (items.length) { add(items, true); bullets = true; }
  }
  if (!names) return null;
  // About an empty list, words such as 'etc.' around it ('No names, companies etc. were found: []') say nothing of names
  // left out; in it they do.
  const unquoted = t => t.replace(QUOTED, '""');
  const more = !names.length ? MORE.test(unquoted(inside)) : bullets ? MORE.test(unquoted(said))
    : MORE.test(unquoted(inside)) || after.some(t => MORE_AFTER.test(t)) || AND_MORE.test(unquoted(said)) || noteMore(unquoted(outside.slice(lead + 1)));
  if (more || refuses(unquoted(said)) || names.some(n => ELIDE.test(n.trim()) || UNFINISHED.test(n.trim()))) cut = true;
  names = names.filter(n => !ELIDE.test(n.trim()));
  if (!names.length && !cut && echoes(outside)) return null;
  return { names, cut, loose };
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
// phrases of two or more capitalised words, those in capitals ('SOFIE JANSSENS, TOM MAES'), and a capitalised word of
// its own that does not start a sentence ('The only name here is Sofie.'), in the order they stand. Not the word a
// sentence starts with ('There', 'The'), which the mask would then hide everywhere, and not a word of a longer phrase.
// Not what the answer itself calls a place, a product or a technology ('the city of New York'), which the local model is
// asked not to list. What of it stands in the text is hidden (features/mask.js namesFrom): a word that is no name hidden
// with it costs less than a name let out, also from a sentence that only tells what the text is about ('It is a question
// for Sofie about the keys.'). But a word of its own the mask hides in every later text, and in every chat when it came
// from your own texts, so never one of the common capitalised words an answer about a text may use, in any sentence: a
// language or a nationality ('which asks for a translation into English'), a common technology ('a Python script'), a
// holiday or a greeting; and not a day or a month ('a meeting on Monday'). Not the first word of a quote of the text,
// which starts a sentence of it ("The text 'Hello there' has no names."). A word ends in a letter: of 'Sofie' in quotes
// the name, without the quote.
const PHRASE = /(?<![\p{L}\p{N}])\p{Lu}\p{Ll}[\p{L}'’-]*(?:[ \t]+(?:(?:van|de|der|den|von|du|la|le|di|da|ten|ter|op)[ \t]+)*\p{Lu}\p{Ll}[\p{L}'’-]*)+/gu;
const CAPS = /(?<![\p{L}\p{N}])\p{Lu}{2,}(?:[ \t]+\p{Lu}{2,})+(?![\p{L}\p{N}])/gu;
const WORD = /(?<!(?:^|[.!?:])\s*)(?<![\p{L}\p{N}])\p{Lu}\p{Ll}[\p{L}'’-]*\p{L}/gu;
const COMMON = new RegExp(`^(?:${['English', 'Dutch', 'Flemish', 'French', 'German', 'Spanish', 'Italian', 'Portuguese', 'Polish', 'Turkish', 'Arabic', 'Chinese',
  'Japanese', 'Korean', 'Russian', 'Greek', 'Swedish', 'Danish', 'Norwegian', 'Finnish', 'Czech', 'Hungarian', 'Romanian', 'Ukrainian', 'Hindi', 'Latin',
  'Frisian', 'Hebrew', 'Persian', 'Vietnamese', 'Indonesian', 'Catalan', 'Croatian', 'Serbian', 'Bulgarian', 'Slovak', 'Mandarin', 'Cantonese',
  'Afrikaans', 'Belgian', 'European', 'American', 'British', 'Python', 'JavaScript', 'TypeScript', 'Java', 'Excel', 'PowerPoint', 'Word', 'Markdown',
  'Linux', 'Windows', 'Docker', 'GitHub', 'Google', 'Gmail', 'Outlook', 'Christmas', 'Easter', 'Halloween', 'Hello', 'Hey', 'Dear', 'Thanks', 'Thank',
  'Please', 'Sorry', 'Welcome', 'Regards', 'Cheers', 'Goodbye', 'Good'].join('|')})$`);
const DATES = /^(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|January|February|March|July|September|October|November|December)$/;
const QUOTE_ON = /^[,;:]?\s+[\p{L}\p{N}]/u;
const KIND = /\b(?:cit(?:y|ies)|towns?|villages?|countr(?:y|ies)|places?|locations?|regions?|provinces?|states?|capitals?|continents?|rivers?|lakes?|seas?|mountains?|islands?|products?|brands?|technolog(?:y|ies)|(?:programming )?languages?|software|apps?|programs?|platforms?|frameworks?|librar(?:y|ies)|tools?|days?|months?|holidays?)(?:\s+(?:of|called|named))?(?:\s+the)?\s*["'“‘]?$/i;
export function phrasesIn(answer) {
  const t = thoughtOut(answer), long = [...t.matchAll(PHRASE), ...t.matchAll(CAPS)];
  const notKind = m => !KIND.test(t.slice(Math.max(0, m.index - 40), m.index)), names = long.filter(notKind);
  const inLong = m => long.some(l => m.index >= l.index && m.index < l.index + l[0].length);
  const quoteStart = m => /["'“‘«]/.test(t[m.index - 1] || '') && QUOTE_ON.test(t.slice(m.index + m[0].length));
  const words = [...t.matchAll(WORD)].filter(m => !inLong(m) && !DATES.test(m[0]) && !COMMON.test(m[0]) && !quoteStart(m));
  const all = [...names, ...words.filter(notKind)];
  return [...new Set(all.sort((a, b) => a.index - b.index).map(m => m[0]))];
}

// A text without the marks on its letters ('Zoë' as 'Zoe'), with the letters that have no such mark written out
// ('Weiß' as 'Weiss', 'Łukasz' as 'Lukasz'), and where each of its characters stands in the text itself.
const FOLD = { ß: 'ss', ẞ: 'SS', ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ı: 'i' };
const MARK = /\p{M}/u;
const foldChar = c => c < '\x80' ? c : [...c.normalize('NFD')].filter(x => !MARK.test(x)).map(x => FOLD[x] || x).join('');
const fold = s => [...s].map(foldChar).join('');
// The local model's answer about one text is read name by name against that text: the last text folded is kept.
let last = { text: null };
// A text with each character as its key: the same key for every two characters that a pattern 'in any case' takes for
// one, to see at once whether a name can stand in a text at all. A pattern for each name the chat knows, made and run
// for every text that is read, holds up the page (a hundred names: most of a second, in any script), and most names are
// not in a short text. The key of a character is its capital in small letters ('ſ' and 'S' as 's', the Kelvin sign as
// 'k', 'ς' and 'Σ' as 'σ'), or the character in small letters where its capital is more than one ('ß', not 'ss'). Newer
// Unicode also takes three such characters for another one (ΐ, ΰ and the ligature ſt): they have that one's key. Each
// of these keys was checked against every character that has a case: a pattern in any case finds no character with
// another key. A text of plain letters is its small letters.
const SAME = { '\u1fd3': '\u0390', '\u1fe3': '\u03b0', '\ufb05': '\ufb06' };
const keyOf = c => { c = SAME[c] || c; const u = c.toUpperCase(); return (u.length === [...c].length ? u : c).toLowerCase(); };
const keysOf = s => /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : [...s].map(keyOf).join('');
const lettersOf = f => { if (f.letters === undefined) f.letters = keysOf(f.bare.replace(/[^\p{L}\p{N}]/gu, '')); return f.letters; };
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
  const chars = [...fold(String(name))].filter(c => /[\p{L}\p{N}]/u.test(c)), word = chars.join('');
  if (chars.length < 2) return [];
  const f = folded(String(text)), { bare, at } = f;
  // its letters and digits stand in the text in a row, or the pattern finds nothing
  if (!lettersOf(f).includes(keysOf(word))) return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${chars.join('[^\\p{L}\\p{N}]{0,3}')}(?![\\p{L}\\p{N}])`, 'giu');
  return [...new Set([...bare.matchAll(re)].map(m => at ? text.slice(at[m.index], at[m.index + m[0].length]) : m[0]))];
}

// The forms of a company (Acme NV, Acme Ltd): a word of a name, never the name of someone.
const FORMS = new Set(['bv', 'nv', 'bvba', 'commv', 'vzw', 'vof', 'srl', 'sa', 'sprl', 'sarl', 'sas', 'gmbh', 'ag', 'kg', 'ug', 'ltd', 'llc', 'inc',
  'plc', 'corp', 'co', 'spa', 'oy', 'ab', 'as', 'holding', 'group', 'company']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The surnames that stand alone in the text next to a full name the local model found ('Sofie Janssens moved in.
// Ask Janssens about the dog.'), when it did not list them itself: the last word of a name of two or more words, as the
// text writes it where it stands as a whole word outside that name, capitalised and of three letters or more. Not a
// company form, and not one that is listed already. Not where it starts a sentence ('Long story short', 'Price: 30
// euro'), and not a word the text also writes in small letters ('how long'): there it may be a word, which the mask
// would hide in any case and in every chat, also from a text of your own. Such a surname is left to the local model,
// which is asked for a surname on its own.
const STARTS = /(?:^|[.!?:;\n])\s*$/;
export function alsoSurnames(found, text) {
  const have = new Set(found.map(n => n.toLowerCase())), out = [];
  let low = null;
  for (const name of found) {
    const words = name.trim().split(/\s+/), lastWord = words[words.length - 1];
    if (words.length < 2 || lastWord.length < 3 || FORMS.has(lastWord.toLowerCase()) || have.has(lastWord.toLowerCase())) continue;
    // a surname that does not stand in the text at all (writtenAs)
    if (!(low = low === null ? keysOf(String(text)) : low).includes(keysOf(lastWord))) continue;
    const rest = String(text).replace(new RegExp(words.map(esc).join('\\s+'), 'giu'), ' ');
    const lone = [...rest.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(lastWord)}(?![\\p{L}\\p{N}])`, 'giu'))];
    if (lone.some(m => m[0] === m[0].toLowerCase())) continue;
    const as = lone.filter(m => !STARTS.test(rest.slice(Math.max(0, m.index - 200), m.index))).map(m => m[0]).find(w => /^\p{Lu}\p{Ll}{2,}$/u.test(w));
    if (as) { out.push(as); have.add(as.toLowerCase()); }
  }
  return out;
}
