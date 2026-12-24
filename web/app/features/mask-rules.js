// What the privacy mask asks the local model and reads in its answer (its list of names, in every shape it gives one),
// where a name stands in a text however the text writes it, and how a text is masked (what is found without a model,
// and the placeholders). No imports and no page: test/unit/mask-names, mask-phone and mask-engine.test.js run it.

// The answer without the thinking a model may do first: what it thinks is no answer, also when it was cut off there.
// Only a block at the very start is thinking: one anywhere else is words around the list.
const thoughtOut = answer => String(answer || '').replace(/^\s*<think>[\s\S]*?(?:<\/think>|$)/i, ' ');
// An item that says there is nothing to list in a word that names no kind ('- None', '1. Nothing found'): no name. One
// that says there are no names ('- No names') says nothing of the street addresses and usernames, and is read as an item
// (namesFrom finds it nowhere in the text); one that says only that there are no personal names ('- No personal names')
// says nothing of the companies either: the list is cut.
const NONE = /^(?:none(?: found)?|nothing(?: found)?|n\/a|-+)\.?$/i;
const SCOPED = /^no (?:other )?personal names?\b/i;
const ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '/': '/' };
const text1 = x => typeof x === 'string' ? x : undefined;
// What a name is, as a local model may give it with the name ('Sofie Janssens (person)', 'Person: Sofie Janssens', 'Jan:
// tenant', {"name": ..., "type": "PER"}): one of a fixed set of words, in any case, with or without an article, '_' or
// '-' for a space and a period at the end. Nothing else said of a name is a kind: not a note that the list goes on
// ('among others', 'et al.'), and not a word of the text. The set holds the same words in Dutch, French and German, the
// languages a text may be written in ('Sofie Janssens (persoon)', 'Firma: Bakkerij De Molen', 'Tom Maes (personne)'), with
// and without the marks on their letters where people write both, and with the articles of those languages as well
// ('de verhuurder', 'la société', "l'entreprise", 'die Firma').
const KIND = new RegExp(`^(?:(?:an?|the|our|my|their|his|her|de|het|een|le|la|les|une?|des|du|der|die|das|den|dem|ein|eine[mnrs]?) |l['’] ?)?(?:${['person', 'persons', 'people', 'personal name', 'name', 'full name', 'first name', 'last name', 'surname',
  'company', 'company name', 'organi[sz]ation', 'organi[sz]ation name', 'org', 'business', 'address', 'street address', 'street', 'username', 'user ?name', 'user',
  'handle', 'e ?mail(?: address)?', 'entity', 'type', 'per', 'loc', 'location', 'place', 'gpe', 'tenant', 'landlord', 'owner', 'ceo', 'cfo', 'cto', 'coo', 'director',
  'manager', 'client', 'customer', 'employee', 'colleague', 'contact', 'sender', 'recipient', 'author', 'signatory', 'neighbou?r', 'partner', 'lawyer', 'accountant',
  'doctor', 'teacher', 'student',
  // Dutch
  'persoon', 'naam', 'voornaam', 'achternaam', 'bedrijf', 'onderneming', 'organisatie', 'adres', 'straat', 'gebruikersnaam', 'huurder', 'verhuurder', 'eigenaar', 'klant',
  'collega', 'werkgever', 'werknemer',
  // French
  'personne', 'nom', 'pr[ée]nom', 'entreprise', 'soci[ée]t[ée]', 'adresse', 'rue', 'utilisateur', "nom d['’]utilisateur", 'locataire', 'propri[ée]taire',
  // German
  'vorname', 'nachname', 'firma', 'unternehmen', 'stra(?:ß|ss)e', 'benutzername', 'mieter', 'vermieter', 'eigent(?:ü|ue|u)mer', 'kunde'].join('|')})$`, 'i');
export const isKind = y => typeof y === 'string' && KIND.test(y.trim().replace(/\.$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' '));
// The words of an item that only says there are more, or who, without naming anyone ('the others', 'among others', 'and
// the rest of them', 'de anderen', 'les autres'): a fixed set, in English, Dutch, French and German, in any case, with
// the letters of their short forms ('o.a.', 'e.a.', 'u.a.'). A number, in digits or in a word up to ten, counts with them
// ('two others', 'de 2 anderen'), but is none of them on its own. An item of only such words is no name, also where the
// text writes it (features/mask.js namesFrom), unless the text writes it as a name ('An', 'Else', 'PLUS'), and the list
// is cut. An item with any other word is read as before.
const FILLER = new Set(['the a an and or of other others rest more remaining among possibly maybe so on etc et al similar people person persons name names everyone',
  'everybody all some few several many them they their list note notes plus also too else someone somebody anyone anybody nobody no one ones whole',
  'de het een en of andere anderen rest meer overige overigen onder enz enzovoort mensen persoon personen naam namen iedereen allen alle sommige enkele ze zij hen',
  'hun lijst notitie ook nog', 'les autres etc personnes', 'die andere anderen usw personen', 'o e u'].join(' ').split(' '));
const COUNT = new Set(['one two three four five six seven eight nine ten twee drie vier vijf zes zeven acht negen tien',
  'un deux trois quatre cinq six sept huit neuf dix ein zwei drei fünf sechs sieben neun zehn'].join(' ').split(' '));
export const isFiller = y => {
  const w = String(y).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return w.every(x => FILLER.has(x) || COUNT.has(x) || /^\p{N}+$/u.test(x)) && (!w.length || w.some(x => FILLER.has(x)));
};
// The name an item of a list gives: the item itself, the text of a list in it that is no kind, or the name, value,
// text, entity, span or word of an object (else its first text), as models that add the kind of each name write it.
const NAME_KEYS = ['name', 'value', 'text', 'entity', 'span', 'word'], KIND_KEYS = ['type', 'kind', 'label', 'category', 'entity_type', 'entity_group', 'tag'];
const nameOf = x => typeof x === 'string' ? x : Array.isArray(x) ? x.find(y => text1(y) && !isKind(y)) || x.find(text1)
  : x && typeof x === 'object' ? [...NAME_KEYS.map(k => x[k]), ...Object.values(x)].find(text1) : undefined;
// An item of a list in a fixed shape: a text; a list of one text, or of a name and its kind; an object with one name and
// at most its kinds. Any other ('{"name": ..., "alias": ...}', '{"first": ..., "last": ...}', a list of names in the
// list, '{"truncated": true}') may hold more names than nameOf gives, or say that the list is not all of them: cut.
const fixedItem = x => typeof x === 'string'
  || (Array.isArray(x) && x.every(text1) && (x.length === 1 || (x.length === 2 && x.some(isKind))))
  || (!!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k => NAME_KEYS.includes(k) || KIND_KEYS.includes(k))
    && NAME_KEYS.filter(k => k in x).length === 1 && text1(x[NAME_KEYS.find(k => k in x)]) !== undefined && KIND_KEYS.every(k => !(k in x) || isKind(x[k])));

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
// JSON.parse keeps only the last copy of a key written twice ('{"names": [...], "names": []}', also as "n\u0061mes" or
// with spaces around it): the names under the first copy would be lost. A value holds all that its JSON says only when
// it has as many keys, in all its objects, as the JSON writes: each text in quotes with a colon after it.
const TEXT = /"(?:\\.|[^"\\])*"(\s*:)?/g;
const keysIn = v => Array.isArray(v) ? v.reduce((n, x) => n + keysIn(x), 0) : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + keysIn(x), Object.keys(v).length) : 0;
const allKept = (json, v) => [...json.matchAll(TEXT)].filter(m => m[1]).length === keysIn(v);
// What a [...] holds: its value as JSON, or for one cut off at the end of the answer the list of its complete items.
function valueOf(b) {
  if (!b.cut) return parsed(b.json);
  const closed = !b.inText && parsed(b.json.replace(/,\s*$/, '') + b.open.slice().reverse().map(c => c === ')' ? ']' : c).join(''));
  if (closed) return closed;
  for (let k = b.ends.length - 1; k >= 0; k--) { const got = parsed(b.json.slice(0, b.ends[k]) + ']'); if (got) return got; }
  return { value: [] };
}

// What the local model is asked when it reads a text for names (features/mask.js namesFrom), and what it is asked the
// second time, at once, when its first answer could not be read: the same, and to give the list alone.
export const NAMES_PROMPT = 'List the personal names, company and organisation names, street addresses and usernames that appear in the text. Reply with a JSON array of strings, nothing else. Reply [] when there are none. Do not list common words, places, products or technologies. List every form in which a name appears, also a first name or surname on its own.';
export const NAMES_AGAIN = NAMES_PROMPT + ' Your last answer could not be read: reply with the JSON array alone, with no other words.';

// An answer of the local model is read only in a few fixed shapes, so that no sentence of it can make a list look like
// all of the names (a note that names were left out, a refusal, the request said back, a name in a sentence). After the
// thinking at its start, a code fence around all of it (with one lead line before the fence, if it likes) and the
// backticks of inline code are taken off, it is read when it is, as a whole: one list in brackets, with nothing before
// it but one lead line and nothing after it; a JSON object of that list (byKind); a bulleted or numbered list, one item
// per line, with at most such a line as its heading; or one of a few answers that there are none (saysNone). A list with
// anything else around it is cut: its names count, but the text is not read. Any other answer is none of these.
const FENCE = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/, LEAD_FENCE = /^([^\n`]+)\n+(```[\s\S]*```)$/, INLINE = /^`([^`\n]+)`$/;
// A JSON object as the whole answer is the list of all its texts when each key is a kind the local model was asked for
// and each value a list of texts, and the keys are 'names' or name every kind it was asked for: personal names, company
// and organisation names, street addresses and usernames ('{"names": [...]}', '{"personal_names": [...], "company_names":
// [...], "street_addresses": [], "usernames": []}'). An item of a kind that says there are none ('"company_names":
// ["None"]') is the empty list of that kind. One that leaves a kind out says nothing of that kind (as 'No personal
// names'), one with any other key may hold a note, and one with a key written twice would lose the names of its first
// copy (allKept): it stays as it is, which is cut.
const KINDS = new Map([['names', 'all'], ...['people', 'persons', 'personal names', 'person names'].map(k => [k, 'person']),
  ...['companies', 'organisations', 'organizations', 'company names', 'organisation names', 'organization names', 'company and organisation names', 'company and organization names'].map(k => [k, 'company']),
  ...['addresses', 'street addresses'].map(k => [k, 'address']), ...['usernames', 'user names'].map(k => [k, 'user'])]);
const kindOf = k => KINDS.get(k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim());
function byKind(s) {
  if (!/^\{[\s\S]*\}$/.test(s)) return s;
  const o = parsed(s), v = o && o.value, e = v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : [], kinds = new Set(e.map(([k]) => kindOf(k)));
  const every = kinds.has('all') || ['person', 'company', 'address', 'user'].every(k => kinds.has(k));
  return e.length && every && allKept(s, v) && e.every(([k, x]) => kindOf(k) && Array.isArray(x) && x.every(y => typeof y === 'string'))
    ? JSON.stringify(e.flatMap(([, x]) => x.filter(y => !NONE.test(y.trim())))) : s;
}
function whole(answer) {
  let s = thoughtOut(answer).trim(); const g = LEAD_FENCE.exec(s);
  if (g && leads(g[1]) && FENCE.test(g[2])) s = g[2];
  const f = FENCE.exec(s); s = f ? f[1].trim() : s;
  const c = INLINE.exec(s); return byKind(c ? c[1].trim() : s);
}
// The one line that may stand before a list, in any case and without its markup ('**Names:**', '## Names'):
// 'Here is'/'Here are'/'Here's', 'the' or 'a', 'extracted' and 'JSON', each if it likes, then list, array, names, output,
// result or answer, maybe 'of strings' or 'of (the) names', 'found', '(that appear) in the text' and 'in JSON (format)',
// or 'JSON' alone; then 'is' or 'are' and a colon if it likes ('Names:', 'Here are the names found in the text:', 'Here
// is a JSON array of strings:', 'Here is the list of names in JSON format:', 'The names are:', 'Here's the JSON:').
const LEAD = /^(?:(?:here is|here are|here['’]s) )?(?:the |a )?(?:extracted )?(?:json )?(?:(?:list|array|names|output|result|answer)(?: of (?:strings|(?:the )?names))?(?: found)?(?: (?:that appear )?in the text)?(?: in json(?: format)?)?|json)(?: (?:is|are))? ?:?$/i;
const leads = t => { t = t.replace(/[*_`#]+/g, '').trim(); return !t.includes('\n') && LEAD.test(t.replace(/\s+/g, ' ')); };
// An answer that is, as a whole, one of these says there are none ('None.', 'Nothing found.', 'n/a'): in any case, with
// or without a period at the end, whatever space stands between its words. Each names no kind. Nothing else does: not
// with a word more ('None at all'), not two of them, and not a sentence about names ('There are no names in this text.',
// 'No names found.'), which says nothing of the street addresses and usernames the local model is asked for as well, so
// that a text whose only private value is one of those would go out as having none. Such a sentence is no usable answer.
// The empty JSON objects of the fixed shapes (byKind) are the empty list, which says none as well.
const NONE_SAID = /^(?:\[\]|none(?: found)?|nothing(?: found)?|n\/a)\.?$/i;
export const saysNone = answer => NONE_SAID.test(whole(answer).replace(/\s+/g, ' '));

// A list that says it is not all of it: '...', '…', 'etc.', 'and 2 more', 'and two more', 'plus 3 others', '(+2 more)',
// 'and others', or a comment. In a [...] it is looked for outside the texts in quotes, so that a name or an address with
// such a mark in it does not count ('Etcetera NV', 'Tom Maes and Others BV'), and in each item as a whole or at its end
// ('and 2 more', 'Tom Maes etc.'). An item that is only such a mark is no name, one that ends in one is the name before
// it, and one that ends in '...' or '…' ('Els Pe...') is a name left unfinished. Of a bulleted or numbered list such a
// mark counts anywhere.
const QUOTED = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'(?=\s*[,\]}:])/g;
const ELIDE = /^(?:\.{2,}|…|etc\.?)$/i, UNFINISHED = /(?:\.{3}|…)$/;
const AND_MORE = /(?:\b(?:and|plus)|\+)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|many|some|several|a few)?\s*(?:more|others?)\b/i;
const MORE = new RegExp(`\\.{3}|…|\\betc\\b|${AND_MORE.source}|\\/\\/|\\/\\*`, 'i');
const LEFT = new RegExp(`(?:^|[\\s,;(])(?:etc\\b\\.?|${AND_MORE.source}(?:\\s+(?:names?|people|persons?))?)[\\s.)]*$`, 'i');
const ITEM = /^[ \t]*(?:[-*•+]|\d+[.)])[ \t]+(.+?)[ \t]*$/;

// The names in an answer of the local model, read in the shapes above: { names, cut, loose }, or null when it holds no
// list. Of a [...] it reads a JSON array of strings, as asked; one in single quotes; one of objects or pairs, each a
// name and its kind (fixedItem; any other object or list in it, or one with a key written twice, makes it cut); one cut
// off at the end of the answer, of which the complete items count (cut); and one of words without quotes. A [...] that
// is no list even with its quotes mended gives the texts in quotes in it, and is cut. Without a [...] it reads the
// lines of a bulleted or numbered list, leaving out an item that says there are none. An item that says there are none
// next to one that names someone ('["Sofie Janssens", "None"]', '- None\n- Sofie Janssens') says two things at once:
// the list is cut. A list that is not an array of strings (in double or single quotes) is loose: it may be a list of
// something else (namesFrom: no answer when nothing of it stands in the text). Of every list namesFrom checks each item
// against the text. More than one [...], words before it other than one lead line, or any word after it: the names of
// every [...] count, but the answer is cut. So is a bulleted list with a line of words that is no item and not its
// heading, or with words after a dash in an item that are no kind.
export function listIn(answer) {
  const said = whole(answer);
  let names = null, cut = false, loose = false, inside = '', lists = 0, from = -1, to = -1;
  const add = (list, isLoose) => { names = [...(names || []), ...list]; if (isLoose) loose = true; };
  for (let i = said.indexOf('['); i >= 0; ) {
    const b = bracketAt(said, i), seg = said.slice(i, b.end + 1), bare = !/["'{}]/.test(seg);
    const got = b.cut && bare ? null : valueOf(b);
    if (from < 0) from = i;
    to = b.end; lists++; inside += seg + ' ';
    if (got && Array.isArray(got.value)) {
      const strict = got.value.every(x => typeof x === 'string'), list = got.value.map(nameOf).filter(x => typeof x === 'string' && !NONE.test(x.trim()));
      // a list of numbers or of empty objects names nothing: it is no list of names
      if (strict || list.length || b.cut) { add(list, !strict); if (b.cut || !got.value.every(fixedItem) || !allKept(b.json, got.value)) cut = true; }
      if (list.length && got.value.map(nameOf).some(x => typeof x === 'string' && NONE.test(x.trim()))) cut = true;
    } else if (bare) {
      // words without quotes; of one cut off, the last may be part of a word
      const words = seg.replace(/^\[|\]$/g, '').split(/[,;\n]/).map(x => x.trim()), list = (b.cut ? words.slice(0, -1) : words).filter(x => x && !NONE.test(x));
      if (list.length || b.cut) { add(list, true); if (b.cut || (list.length && words.some(x => x && NONE.test(x)))) cut = true; }
    } else {
      const list = [...seg.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g)].map(q => q[1] !== undefined ? q[1] : q[2]).filter(x => x && !NONE.test(x));
      if (list.length) { add(list, true); cut = true; }
    }
    i = said.indexOf('[', b.end + 1);
  }
  if (lists) {
    if (lists > 1 || (said.slice(0, from).trim() && !leads(said.slice(0, from))) || said.slice(to + 1).trim()) cut = true;
  } else {
    const items = [];
    said.split(/\r?\n/).filter(l => l.trim()).forEach((l, k) => {
      const m = ITEM.exec(l);
      // its first line may be the heading ('Names found:', '**Names:**', '- Names found:')
      if (k === 0 && leads((m ? m[1] : l).replace(/[*_`]+/g, ''))) return;
      if (m) items.push(m[1]); else cut = true;
    });
    // '**Sofie Janssens** – a person': the name without its markup and without its kind after a dash; words there that
    // are no kind ('- Sofie Janssens - and there are more') make it cut. An item that says there are none in a word that
    // names no kind ('- None', '- Nothing found.') names no one; next to one that names someone it makes the list cut.
    const dashed = x => x.replace(/[*_`]+/g, '').split(/\s+[-–—]\s+/), none = x => NONE.test(x) || saysNone(x);
    if (items.some(x => { const d = dashed(x); return d.length > 2 || (d.length === 2 && !isKind(d[1])); })) cut = true;
    const plain = items.map(x => dashed(x)[0].replace(/^["'“‘]+|["'”’,;]+$/g, '').trim()).filter(Boolean);
    if (plain.some(none) && plain.some(x => !none(x))) cut = true;
    if (items.length) add(plain.filter(x => !none(x)), true);
  }
  if (!names) return null;
  const unquoted = t => t.replace(QUOTED, '""');
  if (MORE.test(unquoted(lists ? inside : said)) || names.some(n => ELIDE.test(n.trim()) || UNFINISHED.test(n.trim()) || LEFT.test(n.trim()) || SCOPED.test(n.trim()))) cut = true;
  names = names.map(n => LEFT.test(n.trim()) ? n.trim().replace(LEFT, '').replace(/[\s,;]+$/, '') : n).filter(n => n.trim() && !ELIDE.test(n.trim()) && !SCOPED.test(n.trim()));
  return { names, cut, loose };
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

// Whether the text writes a word as a name: a word that is also a word for what a name is, or that only says there are
// more ('Per', 'The Place', 'An', 'PLUS'). Each of its words has a capital wherever the text writes it (in any case, as
// whole words), and, with lead, it stands at least once not at the start of a sentence or a line, where any word has
// one. 'Per' in 'Per Olsen called. Per pays.' is a name; in a text that also says 'per month', or 'the landlord', 'the
// others', it is a word.
const hitsOf = (t, y) => { const words = String(y).trim().split(/\s+/).filter(Boolean);
  return words.length ? [...t.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${words.map(esc).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu'))] : []; };
export function asName(text, y, lead) {
  const t = String(text), hits = hitsOf(t, y);
  return hits.length > 0 && hits.every(m => m[0].split(/\s+/).every(w => /^\p{Lu}/u.test(w)))
    && (!lead || hits.some(m => !STARTS.test(t.slice(Math.max(0, m.index - 200), m.index))));
}
// whether the text writes y right after an article ('the Landlord', 'de Huurder', 'der Mieter'): there it
// is a word with a capital (a defined term), not a name.
const ARTICLE = /(?:^|[^\p{L}\p{N}])(?:an?|the|our|my|their|his|her|de|het|een|le|la|les|une?|des|du|der|die|das|den|dem|ein|eine[mnrs]?)\s+["'“‘]?$|(?:^|[^\p{L}\p{N}])l['’]\s*$/iu;
export const afterArticle = (text, y) => { const t = String(text); return hitsOf(t, y).some(m => ARTICLE.test(t.slice(Math.max(0, m.index - 30), m.index))); };
// whether the text writes y at least once next to a word in small letters on the same line ('Vraag An
// naar', 'bij PLUS voor'): in a text in capitals ('THE OTHERS'), or a heading in title case ('And Others'), it is not.
export const lowNear = (text, y) => { const t = String(text), low = w => !!w && /^[("'“‘]*\p{Ll}/u.test(w);
  return hitsOf(t, y).some(m => { const b = /(\S+)[ \t]+$/u.exec(t.slice(Math.max(0, m.index - 60), m.index)), a = /^[ \t,]+(\S+)/u.exec(t.slice(m.index + m[0].length, m.index + m[0].length + 60));
    return low(b && b[1]) || low(a && a[1]); }); };

// The name in an item that gives it with what it is, in the fixed shapes that are read (features/mask.js namesFrom):
// without what it is in brackets at its end ('Sofie Janssens (tenant)'), without a label in front ('Naam: Sofie
// Janssens'), without what it is after a colon, a dash or a comma ('Jan: tenant', 'Tom Maes, de verhuurder'), or without
// both ('Person: José García (CEO)'). Any other item is its own name. When the name left is a word for what a name is as
// well ('Per: person', 'de verhuurder (persoon)'), it gives none (null): which of the two is the name is not said.
export function nameIn(x) {
  const strip = (y, cut) => {
    y = y.trim(); let m;
    if ((m = /^(.+?)\s*\(([^()]+)\)$/.exec(y)) && isKind(m[2])) return strip(m[1], true);
    if ((m = /^([^:]+?)\s*:\s+(.+)$/.exec(y))) { if (isKind(m[1])) return strip(m[2], true); if (isKind(m[2])) return strip(m[1], true); }
    if ((m = /^(.+?)(?:\s+[-–—]\s+|\s*,\s+)(.+)$/.exec(y)) && isKind(m[2])) return strip(m[1], true);
    return cut && isKind(y) ? null : y;
  };
  return strip(String(x), false);
}

/* ---- what is found without a model ---- */
// A date, day or month first (03.12.2026, 12/03/2026) or the year (2026-12-03).
const DATE = String.raw`(?:(?:19|20)\d{2}[.\/-](?:0?[1-9]|1[0-2])[.\/-](?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])[.\/-](?:0?[1-9]|[12]\d|3[01])[.\/-](?:19|20)\d{2})`;
// A long number: digits in groups split by a space, dot, dash or slash (on one line: a number per line is a list), maybe
// with a + and a first group in brackets in front. It stands after anything but a letter or a digit ("tel:0475…"), and
// not inside another number (978-3-16-…, the 5 of 0,5). A date is passed over whole, so that a number right after it is
// still found.
const GAP = String.raw`[\p{Zs}./-]`;
const NUM = String.raw`(?:\+\d{1,3}${GAP}?)?(?:\(?0?\d{1,4}\)?${GAP}?)\d{2,4}(?:${GAP}?\d{2,4}){1,5}`;
const LONG = new RegExp(String.raw`(?<![\p{L}\p{N}])(?<!\p{N}[.,/-])(?:(${DATE})(?!\p{N})|${NUM}(?![\p{L}\p{N}]))`, 'gu');
// What a long number is. A phone number has at least 8 digits and starts with + or 0 (+32 475…, 0032 475…, 0475…,
// (02) …), or has the form of the United States (555-123-4567, 1-800-555-1234). Any other number of 9 digits or more is
// hidden as well: a card, account or national number (4111 1111 1111 1111, 123-45-6789, 85.07.30-033.28). A date, a
// decimal (3.14159265), an amount in thousands (12.500.000) and a time in seconds or milliseconds (1733241600) are none.
function numberKind(m, date) {
  const n = m.replace(/\D/g, '').length;
  if (date || /^(?:0|[1-9]\d*)\.\d+$/.test(m)) return '';
  if (n >= 8 && (/^(?:\+|\(?0)/.test(m) || /^(?:1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s./-])\d{3}[\s./-]\d{4}$/.test(m))) return 'PHONE';
  return n >= 9 && !/^\d{1,3}(?:\.\d{3})+$/.test(m) && !/^1\d{9}(?:\d{3})?$/.test(m) ? 'NUMBER' : '';
}
// Each kind of value, in the order it is looked for: a value found is no longer there for the kinds after it. A line
// with a function gets the kind of each match from it, and leaves a match for which it gives ''.
const MASK_RE = [
  ['VAT', /\b[A-Z]{2}\s?0?\d{3}[.\s]?\d{3}[.\s]?\d{3}\b/g],                              // BE 0123.456.789 and similar VAT numbers
  ['COMPANYNR', /\b0\d{3}\.\d{3}\.\d{3}\b/g],                                             // Belgian company number (KBO)
  ['ORG', /\b(?:[A-Z][\p{L}\p{N}&'-]*\s+){1,4}(?:BV|NV|BVBA|CommV|VZW|VOF|SRL|SA|SPRL|GmbH|AG|Ltd|LLC|Inc|BV\.|N\.V\.|B\.V\.)(?![\p{L}\p{N}])/gu],
  ['EMAIL', /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],                                 // tried at the start of a word only: a long token stays fast
  ['IBAN', /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g],
  ['IP', /\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  ['PHONE', LONG, numberKind],                                                            // or NUMBER
];
// The text with each value found replaced by what put(kind, value) gives for it.
export function valuesIn(text, put) {
  for (const [kind, re, kindOf] of MASK_RE) text = text.replace(re, (m, ...g) => { const k = kindOf ? kindOf(m, ...g) : kind; return k ? put(k, m) : m; });
  return text;
}

/* ---- masking a text (features/mask.js maskText) ---- */
// Masking a text of a chat takes time in proportion to its length, also when the chat knows thousands of values: what
// it needs of the chat's map and words is kept in a state of its own (masker()), made again only when they change,
// never once for each value. The state is not saved or synced: features/mask.js keeps one per chat, in the page.
//
// maskWith(state, map, words, text, keep) masks text, in four parts:
//   (1) its index of map (placeholder → real value, the chat's maskMap, which it fills): the lower-cased real value →
//       placeholder, and per kind the highest number in use. A new placeholder is ⟦KIND-n⟧ with n the highest + 1, so
//       never one that exists, also when two devices merged their maps with a gap.
//   (2) the values the map knows, wherever they stand, in one pass;
//   (3) what valuesIn finds;
//   (4) the words (strings) it hides as names, in one pass, as one RegExp of all of them.
// keep: lower-cased real values left as they are (features/mask.js fills it from the chat's maskKeep). A kept value
// goes whole: where (2) or (3) finds it, it stands under a mark of its own while the later parts run, which they pass
// over as they pass over a placeholder, and the mark is put back at the end. So a word or a pattern inside it (the
// surname in a kept e-mail address, a name in a kept company) does not break it, and what is around it is masked as it
// would be around its placeholder. A word that is kept is found as a word still, and left as the text writes it. It
// shields only what stands inside it, never a longer value that holds it and is not kept: see unshield.
export const masker = () => ({ map: null, size: -1, last: '', lastVal: undefined, sure: false, keepKey: '', keep: new Set(), back: new Map(), top: new Map(),
  edges: new Map(), ends: new Map(), nodes: 1, exact: new Map(), kept: new Set(), keptLow: false, keptAs: new Set(), hold: null,
  wordsIn: null, wordRe: null, wordOf: new Map(), rank: new Map(), wordList: [], slow: new Map() });
const NO_KEEP = new Set();
// A placeholder as the service gets it, or as the sandbox names a file with it (_NAME-1_).
const PH_AT = /⟦[A-Z]+-\d+⟧|_[A-Z]+-\d+_/y, PH_WHOLE = /^⟦[A-Z]+-\d+⟧$/, PH_KEY = /^⟦([A-Z]+)-(\d+)⟧$/;
// A value of letters only, with spaces, hyphens or apostrophes between them (Jan, Sofie Janssens, Anne-Marie, O'Neill).
const WORDLIKE = /^\p{L}(?:[\p{L}\p{M}' ’-]*[\p{L}\p{M}])?$/u, LL = /^\p{Ll}$/u, LU = /^\p{Lu}$/u, HAS_LL = /\p{Ll}/u, AN = /^[\p{L}\p{N}]$/u, HAS_AN = /[\p{L}\p{N}]/u;
// What a run goes on with past a hit (unshield): a gap of a long number (GAP, one UTF-16 unit) between digits, a space
// and a group of four of an account number; and what it does not go on from: a date that ends the text before a gap,
// and digits that a letter follows.
const DATE_END = new RegExp(String.raw`(?<!\d)(?:${DATE})$`), GAP_AT = new RegExp(`^${GAP}$`, 'u'), DIGIT_AT = /^\d$/, LETTER_AT = /^\p{L}$/u;
const IBAN_ON = /^\s[A-Z0-9]{4}/;
const OTHER = 0, LOW = 1, CAP = 2;
// The letter at i, and the one that ends right before i, as whole code points.
const cpAt = (t, i) => { const c = t.codePointAt(i); return c === undefined ? '' : String.fromCodePoint(c); };
const cpBefore = (t, i) => { const lo = t.charCodeAt(i - 1); return i >= 2 && lo >= 0xdc00 && lo <= 0xdfff && t.charCodeAt(i - 2) >= 0xd800 && t.charCodeAt(i - 2) <= 0xdbff ? t.slice(i - 2, i) : t.charAt(i - 1); };
// After a name, as (?=s?(?!\p{Ll})) says it: no small letter, or an s and then none.
const nameEnds = (t, e) => t.charCodeAt(e) === 0x73 ? !LL.test(cpAt(t, e + 1)) : !LL.test(cpAt(t, e));

// (1) The index, made again when the map holds other entries than when it was made: another object (a pull gives
// one), or another number of entries or another newest one. The entries are counted once each time the page's code
// runs, not for each text of a request: while it runs nothing but this engine adds to the map (the page does one thing
// at a time), and a pull or a merge comes in a run of its own.
function indexOf(st, map, keep) {
  const keepKey = keep.size ? [...keep].join('\n') : '';
  if (st.map === map && st.sure && st.keepKey === keepKey) return;
  const keys = Object.keys(map), last = keys.length ? keys[keys.length - 1] : '';
  if (!st.sure) { st.sure = true; queueMicrotask(() => { st.sure = false; }); }
  if (st.map === map && st.size === keys.length && st.last === last && st.lastVal === map[last] && st.keepKey === keepKey) return;
  Object.assign(st, { map, size: keys.length, last, lastVal: map[last], keepKey, back: new Map(), top: new Map(), edges: new Map(), ends: new Map(), nodes: 1, exact: new Map(), kept: new Set(), keptLow: false, keptAs: new Set() });
  for (const ph of keys) {
    const real = map[ph], m = PH_KEY.exec(ph);
    if (m && +m[2] > (st.top.get(m[1]) || 0)) st.top.set(m[1], +m[2]);
    if (typeof real !== 'string' || !real) continue;
    st.back.set(real.toLowerCase(), ph);                                // the last one with this value, as before
    know(st, real, ph, keep);
  }
}
// A value the map knows goes into a tree of its letters, which finds every known value in a text in one pass. Before,
// the text was gone over once for each value, which made a long request with many known values slow. A placeholder
// that stands for itself (an export keeps one whose value the chat does not name) has nothing to replace. A value the
// chat sends as it is goes into the tree as well, marked kept: found there it is held whole (masker), and a longer
// known value that holds it still wins, as a hidden 'Jan Peeters' does with only 'Peeters' kept. A longer value that
// the map does not know yet wins as well, by unshield. A kept value that is no name (an address, a number, an account
// number) goes into a tree of its own (node 1 is its root) in small letters, so that (2) holds it in any capitals, as
// the text writes it (JAN@X.BE, be68 5390 0754 7034). Before, the tree held a kept value only in the capitals the map
// writes it, so in others only a pattern found it, and the pattern of account numbers takes capitals only: a kept
// account number in small letters was hidden in part ('Pay be68 ⟦NUMBER-1⟧'). A kept name is held as it is written,
// and (4) finds it in any capitals, as a word. A value that is not kept is found as the map writes it, as before.
const LOW_ROOT = 1, LOWER = new Map();
// A letter of a kept value in small letters, one UTF-16 unit for one, as small() makes a letter of a word.
const lowUnit = c => {
  if (c < 0x80) return c >= 0x41 && c <= 0x5a ? c + 32 : c;
  let l = LOWER.get(c);
  if (l === undefined) { const s = String.fromCharCode(c).toLowerCase(); LOWER.set(c, l = s.length === 1 ? s.charCodeAt(0) : c); }
  return l;
};
function know(st, real, ph, keep) {
  if (PH_WHOLE.test(real)) return;
  const kept = keep.has(real.toLowerCase()), name = WORDLIKE.test(real), low = kept && !name;
  if (!kept && !st.exact.has(real)) st.exact.set(real, ph);            // the first one with this value, as before
  let node = low ? LOW_ROOT : 0;
  for (let i = 0; i < real.length; i++) {
    const c = real.charCodeAt(i), k = node * 0x10000 + (low ? lowUnit(c) : c);
    let next = st.edges.get(k); if (next === undefined) st.edges.set(k, next = ++st.nodes); node = next;
  }
  st.ends.set(node, name ? HAS_LL.test(real) ? LOW : CAP : OTHER);
  if (kept) st.kept.add(node);
  if (low) { st.keptLow = true; st.keptAs.add(real); }
}
// (2) The known values, matched in their case exactly. A value made of letters (a name) is not replaced where a small
// letter follows it, with an s between or not: with Jan known, January and Janet stay (also in a file the sandbox
// gets), while Jans and Jan2024 are hidden. What stands before it does not count: JSON and code glue a name to an
// escape ("Call\nSofie"), file names and codes to a word or a digit (OfferteJanssens, 2024Sofie), and a capital may
// follow (JanssensBV). The price: a name glued to a small word after it (Janssenslaan) stays. A name in capitals (ING,
// KBC) is not replaced after a capital either (WARNING, logging.WARNING), unless a value replaced right before it ends
// there. Any other value (an address, a number) is replaced wherever it stands. A placeholder the text already holds
// stays whole (the sandbox's form when it is one of this chat), so that a name in capitals (AME) does not make
// ⟦NAME-1⟧ into ⟦N⟦NAME-2⟧-1⟧. Where two known values overlap, the one that starts first wins, and of two that start at
// the same place the longer; before, each value was replaced in turn, the longest first, wherever it started. A name
// glued to a value replaced right after it ('Janssensjan@x.be') no longer has a small letter after it: the text is gone
// over once more, as the value after it was replaced first before. A kept value that is no name is held in any
// capitals (know).
function known(st, map, text, again = true) {
  if (!st.ends.size) return text;
  const n = text.length, edges = st.edges, ends = st.ends;
  let out = '', from = 0, after = -1, glued = null, retry = false;
  for (let i = 0; i < n;) {
    const c = text.charCodeAt(i);
    if (c === 0x27e6 || c === 0x5f) {
      PH_AT.lastIndex = i; const m = PH_AT.exec(text);
      if (m && (c === 0x27e6 || map[`⟦${m[0].slice(1, -1)}⟧`])) { i += m[0].length; continue; }
    }
    let node = edges.get(c), best = -1, at = 0, low = false;
    for (let j = i + 1; node !== undefined; j++) {
      const kind = ends.get(node);
      if (kind === OTHER) { best = j; at = node; }
      else if (kind !== undefined && (kind === LOW || i === after || !LU.test(cpBefore(text, i)))) { if (nameEnds(text, j)) { best = j; at = node; } else (glued || (glued = new Set())).add(j); }
      if (j >= n) break;
      node = edges.get(node * 0x10000 + text.charCodeAt(j));
    }
    // a kept value that is no name, in any capitals; the longer one wins, as above
    node = st.keptLow ? edges.get(LOW_ROOT * 0x10000 + lowUnit(c)) : undefined;
    for (let j = i + 1; node !== undefined; j++) {
      if (j > best && ends.has(node)) { best = j; at = node; low = true; }
      if (j >= n) break;
      node = edges.get(node * 0x10000 + lowUnit(text.charCodeAt(j)));
    }
    if (best < 0) { i++; continue; }
    if (glued && glued.has(i)) retry = true;
    const real = text.slice(i, best);
    // held in other capitals than the map writes it: without keep no value of the map stands there (unshield)
    out += text.slice(from, i) + (st.kept.has(at) ? st.hold(real, low && !st.keptAs.has(real)) : st.exact.get(real));
    from = i = after = best;
  }
  out = from ? out + text.slice(from) : text;
  return retry && again ? known(st, map, out, false) : out;
}
// (4) The words, in one RegExp: a tree of their letters (in small letters; any space between their parts is one, and
// stands for any white space), which the browser goes through in one pass whatever their number. Each word is matched
// as before: not after a letter or a digit, then an optional s and no letter, in any case; an s or digits glued to its
// end (the Dutch possessive "Sofies", a file name "offerte_Janssens2024") stay after the placeholder. A word the chat
// sends as it is stays in the pattern, and where it is found it is left as the text writes it: so a shorter word inside
// it (the surname of a kept full name) does not break it, also where it is written in capitals.
const small = c => { const l = c.toLowerCase(); return l.length === c.length ? l : c; };
const keyOfWord = w => [...w.replace(/\s+/g, ' ')].map(small).join('');
function wordsOf(st, words) {
  if (st.wordsIn === words || (st.wordsIn && st.wordsIn.length === words.length && st.wordsIn.every((w, i) => w === words[i]))) return;
  st.wordsIn = words;
  // yours, those found in the chat, those of your own texts: each once, the longest first, as features/mask.js gives them
  const list = [...new Set(words.filter(w => typeof w === 'string').map(w => w.trim()).filter(w => w.length > 1))]
    .sort((a, b) => b.length - a.length);
  st.wordList = list; st.rank = new Map(list.map((w, i) => [w, i])); st.wordOf = new Map(); st.slow = new Map();
  const root = new Map();
  for (const w of list) {
    const key = keyOfWord(w);
    if (st.wordOf.has(key)) continue;                                  // written otherwise only in case or space: the first one counts
    st.wordOf.set(key, w);
    let node = root;
    for (const ch of key) { if (!node.has(ch)) node.set(ch, new Map()); node = node.get(ch); }
    node.set('', null);
  }
  const src = node => {
    const alts = []; let end = false;
    for (const [ch, next] of node) if (ch === '') end = true; else alts.push((ch === ' ' ? '\\s+' : esc(ch)) + src(next));
    if (!alts.length) return '';
    const one = alts.length === 1 && !end ? alts[0] : `(?:${alts.join('|')})`;
    return end ? `${one}?` : one;
  };
  // a placeholder comes first, so that a word that is also a kind (Name, Phone) does not break one the text holds
  st.wordRe = root.size ? new RegExp(`(⟦[A-Z]+-\\d+⟧|_[A-Z]+-\\d+_)|(?<![\\p{L}\\p{N}])(?:${src(root)})(?=s?(?![\\p{L}]))`, 'giu') : null;
}
// The word a match is: the one written as it is, in small letters and with one space. A letter that only the browser's
// rules of case take for another (ſ for s, the Greek final ς in capitals) is looked up word by word, and what is found
// anyway is hidden as it stands. That look-up is done once for each way a hit is written, not for each place it stands:
// it makes a pattern of every word, and a text that writes such a name many times would take the time of hits × words.
const wordFor = (st, hit) => {
  const w = st.wordOf.get(keyOfWord(hit)); if (w !== undefined) return w;
  let s = st.slow.get(hit);
  if (s === undefined) st.slow.set(hit, s = st.wordList.find(x => new RegExp(`^${x.split(/\s+/).map(esc).join('\\s+')}$`, 'iu').test(hit)) || hit);
  return s;
};
function hidden(st, map, text, put) {
  const re = st.wordRe; if (!re) return text;
  const hits = []; re.lastIndex = 0;
  for (let m; (m = re.exec(text));) {
    if (m[1] === undefined) { const w = wordFor(st, m[0]); if (!st.keep.has(w.toLowerCase())) hits.push([m.index, m[0], w]); }   // a kept word stays as it is written
    else if (m[1][0] !== '⟦' && !map[`⟦${m[1].slice(1, -1)}⟧`]) re.lastIndex = m.index + 1;      // not one of this chat: read on inside it
  }
  if (!hits.length) return text;
  // The words new to the map get their placeholders the longest first, as when each word was looked for in turn.
  const rank = w => st.rank.has(w) ? st.rank.get(w) : Infinity;
  [...new Set(hits.map(h => h[2]))].sort((a, b) => rank(a) - rank(b)).forEach(w => put('NAME', w));
  let out = '', at = 0;
  for (const [i, hit, w] of hits) { out += text.slice(at, i) + put('NAME', w); at = i + hit.length; }
  return out + text.slice(at);
}
// (2b) A kept value shields what stands inside it, never a longer value that holds it: a full name the chat hides
// that starts with a kept first name (Jan Willemsen, with Jan kept), another address or a longer number that holds a
// kept one (sales-info@numonix.be), a double name with a kept surname (Claes-Peeters). (2) marks a kept value before (3)
// and (4) run, so they would no longer see such a longer value: it went out whole, or, kept itself, lost a word the
// chat hides in the rest of it. So the words and the patterns are tried on the text with the kept values put back, and
// where one finds a longer value that holds a kept one, that kept value is put back before (3) and (4), which then take
// the longer value whole, as they did before the shorter value was kept: hidden, or left as it is when it is kept too.
// A company (ORG) does not count here: its pattern takes a word in capitals before the company as well (Pay Numonix BV),
// which would break a kept company. The kept values lie in the text in order and apart, so each hit looks for those
// it overlaps by halving, and the time stays in proportion to the text.
function unshield(st, map, text, held, mark, other) {
  const spans = [];                         // [start, end, number of the mark, held in other capitals] in plain
  let plain = '', at = 0;
  mark.lastIndex = 0;
  for (let m; (m = mark.exec(text));) {
    plain += text.slice(at, m.index);
    const real = held[+m[1]];
    spans.push([plain.length, plain.length + real.length, +m[1], other.has(+m[1])]);
    plain += real; at = m.index + m[0].length;
  }
  if (!spans.length) return text;
  plain += text.slice(at);
  const free = new Set();
  // The patterns of numbers (all but the one of addresses) read groups split by one space, dot, slash or dash as one
  // value, so a kept number with another number one such gap before or after it is one hit. Such a hit holds the kept
  // value only where it goes on from it inside a group: a letter or digit right before or right after it (0475 12 34 567
  // holds 0475 12 34 56). Across a gap the other number is a neighbour, which (3) hides whole next to the kept value.
  // An address goes on from a kept one over a dash or a dot as well (sales-info@numonix.be), a word over a space. An
  // address that adds no letter or digit to the kept one is that address with a dot or a dash glued to it, as the next
  // message reads 'Tel ⟦PHONE-1⟧.info@numonix.be' when it masks the earlier ones again: the kept address goes as it is.
  const goesOn = (s, a, b) => (s[0] > a && AN.test(cpBefore(plain, s[0]))) || (s[1] < b && AN.test(cpAt(plain, s[1])));
  const adds = (lo, end, a, b) => {                                    // a letter or digit of the hit outside spans[lo..end)
    let at = a;
    for (let k = lo; k < end; k++) { if (HAS_AN.test(plain.slice(at, Math.max(at, spans[k][0])))) return true; at = Math.max(at, spans[k][1]); }
    return at < b && HAS_AN.test(plain.slice(at, b));
  };
  // A hit that is cut off from a run lets nothing go. With the kept value let go (3) would hide the hit and leave the
  // rest of the run, too short to be a value on its own, as it is ('Call ⟦PHONE-2⟧ 678 now.'), where without keep it is
  // hidden. Held, the text is masked as it is around the kept value's placeholder, so nothing goes out that goes out
  // without keep. A hit of any kind is cut off from a run of numbers where it starts or ends with digits that a gap and
  // two digits, a group the pattern of numbers takes, stand next to: a long number goes on further than its pattern
  // reaches (seven groups, eight with a country code), an account number goes on with a dash, an IP address with a
  // fifth group, an address holds a group of a phone number glued to it (02 123 45 67.info@numonix.be). A lone digit
  // is no such group: 'Call 0475 12 34 567 3 times' holds the kept 0475 12 34 56, and is hidden whole. Nor are digits
  // glued to a letter of the hit that is not the kept value's ('02 123 45 67xjan@x.be'): around the placeholder the
  // pattern of numbers would not take them either, and the hit, let go, hides them. Nor is a date or an amount that ends
  // right before the gap a run that a number, an account number or an IP address goes on from ('On 03.12.2026 0475 12 34
  // 567', 'Pay 1.250,00 …'): the pattern of numbers reads a date on its own and ends no run with the cents of an amount,
  // so such a hit holds nothing of the text before the gap, and is hidden whole. After other digits it is cut off, also
  // where it starts with the kept value: let go, the kept value can be read otherwise by a run before it, one that starts
  // after another kept value or an account number glued to it. Nor, at its end, are two digits that a letter follows
  // ('12x', '25th', '10am') more of a run: the pattern of numbers does not take them. Digits that are a kept value's
  // still count, as the run meets its placeholder there. An account number is cut off where a space and a group of four
  // follow it as well, an address where the @ of another address glued to it does: such a hit (jan@x.be-info) is the
  // front of that address, not an address that holds the kept one.
  const inKept = (lo, end, i) => { for (let k = lo; k < end; k++) if (spans[k][0] <= i && i < spans[k][1]) return true; return false; };
  const keptIn = (x, y) => {                                           // a kept value stands in plain[x..y)
    let lo = 0, hi = spans.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (spans[mid][1] <= x) lo = mid + 1; else hi = mid; }
    return lo < spans.length && spans[lo][0] < y;
  };
  const dated = a => {                                                 // a date or an amount ends right before the gap at a - 1
    let h = a - 2; while (DIGIT_AT.test(plain.charAt(h - 1))) h--;     // the digits before the gap start at h
    const w = Math.max(0, a - 12);
    return !keptIn(Math.min(w, h - 2), a - 1)
      && (DATE_END.test(plain.slice(w, a - 1)) || (plain.charAt(h - 1) === ',' && DIGIT_AT.test(plain.charAt(h - 2))));
  };
  const cut = (kind, a, b, lo, end) => {
    let j = a, i = b;                                                  // the digits the hit starts with, and those it ends with
    while (j < b && DIGIT_AT.test(plain.charAt(j))) j++;
    while (i > a && DIGIT_AT.test(plain.charAt(i - 1))) i--;
    if (j - a >= 2 && GAP_AT.test(plain.charAt(a - 1)) && DIGIT_AT.test(plain.charAt(a - 2)) && DIGIT_AT.test(plain.charAt(a - 3))
      && (!AN.test(cpAt(plain, j)) || inKept(lo, end, j)) && (kind === 'EMAIL' || !dated(a))) return true;
    if (i < b && GAP_AT.test(plain.charAt(b)) && DIGIT_AT.test(plain.charAt(b + 1)) && DIGIT_AT.test(plain.charAt(b + 2))
      && (!AN.test(cpBefore(plain, i)) || inKept(lo, end, i - 1))) {
      let k = b + 3; while (DIGIT_AT.test(plain.charAt(k))) k++;       // the digits after the gap end at k
      if (!LETTER_AT.test(cpAt(plain, k)) || keptIn(b, k + 1)) return true;
    }
    return kind === 'EMAIL' ? plain.charCodeAt(b) === 0x40 : kind === 'IBAN' && IBAN_ON.test(plain.slice(b, b + 5));
  };
  // A kept value held in other capitals than the map writes it (be68 5390 0754 7034) stands where, without keep, no
  // value of the map stands: there the patterns read it as the text writes it, and a pattern hit that runs into it or
  // out of it (be68 5390 0754 7034 12 34, a long number from 5390 on) hides what it takes of the text around it. Held,
  // that hit would be broken at the kept value, and the rest of it could go out as it is. So such a hit is masked as it
  // is without keep: each kept value in other capitals it touches goes, also one that it holds and that would have made
  // it a cut-off front ('JAN@X.BE-JAN' of JAN@X.BE-JAN@X.BE-info@numonix.be), and one in the map's capitals is held.
  // A kept value that a hit cut off from a run holds is held, also where another hit holds it too and would let it go:
  // let go, (3) can read it into the hit that is cut off all the same, where that hit's pattern comes first, and leave
  // the rest of the run as it is ('els@x.be_780123.456.789-sales-info' of a kept 0123.456.789, and '@numonix.be' went
  // out). Only a hit that runs into a kept value in other capitals lets that value go all the same: as without keep.
  // kind: the kind of the pattern that found the hit, none for a word
  const pinned = new Set(), asWithout = new Set();
  const over = (a, b, kind) => {
    let lo = 0, hi = spans.length;                                     // the first kept value that ends after a
    while (lo < hi) { const mid = (lo + hi) >> 1; if (spans[mid][1] <= a) lo = mid + 1; else hi = mid; }
    let end = lo, other = false;                                       // spans[lo..end) touch the hit
    for (; end < spans.length && spans[end][0] < b; end++) {
      const s = spans[end];
      if (s[3] && (s[0] < a || s[1] > b) && !(s[0] <= a && b <= s[1])) other = true;
    }
    if (kind && other) {
      for (let k = lo; k < end; k++) if (spans[k][3] && !(spans[k][0] <= a && b <= spans[k][1])) asWithout.add(spans[k][2]);
      return;
    }
    let isCut, own;
    for (let k = lo; k < end; k++) {
      const s = spans[k];
      if (s[0] <= a && b <= s[1]) continue;                            // the hit stands in the kept value, or is it
      if (s[0] < a || s[1] > b) continue;                              // the hit runs into it or out of it: held
      if (kind === 'EMAIL') { if (own === undefined) own = adds(lo, end, a, b); if (!own) continue; }   // the kept address with a dot or a dash
      else if (kind && !goesOn(s, a, b)) continue;                     // a number next to it across a gap
      if (isCut === undefined) isCut = !!kind && cut(kind, a, b, lo, end);
      if (isCut) { pinned.add(s[2]); continue; }
      free.add(s[2]);
    }
  };
  const re = st.wordRe;
  if (re) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(plain));) {
      if (m[1] === undefined) over(m.index, m.index + m[0].length);
      else if (m[1][0] !== '⟦' && !map[`⟦${m[1].slice(1, -1)}⟧`]) re.lastIndex = m.index + 1;   // as hidden() reads it
    }
  }
  for (const [kind, r, kindOf] of MASK_RE) {
    if (kind === 'ORG') continue;
    for (const m of plain.matchAll(r)) if (!kindOf || kindOf(...m)) over(m.index, m.index + m[0].length, kind);
  }
  for (const k of pinned) free.delete(k);
  for (const k of asWithout) free.add(k);
  return free.size ? text.replace(mark, (m, k) => free.has(+k) ? held[+k] : m) : text;
}
export function maskWith(st, map, words, text, keep = NO_KEEP) {
  if (!text) return text;
  indexOf(st, map, keep);
  wordsOf(st, words);
  // What the chat sends as it is stands under a mark of its own while the text is masked (masker), one the text does not
  // hold already, and is put back at the end as the text wrote it.
  let tag = 'KEPT'; while (text.includes(`⟦${tag}-`)) tag += 'X';
  const held = [];
  const other = new Set();                                             // the marks of kept values held in other capitals
  st.keep = keep; st.hold = (real, odd) => { if (odd) other.add(held.length); held.push(real); return `⟦${tag}-${held.length - 1}⟧`; };
  const put = (kind, real) => {
    const low = real.toLowerCase();
    if (keep.has(low)) return st.hold(real);
    let ph = st.back.get(low);
    if (ph === undefined) {
      let n = (st.top.get(kind) || 0) + 1;
      while (map[`⟦${kind}-${n}⟧`] !== undefined) n++;
      ph = `⟦${kind}-${n}⟧`; map[ph] = real;
      // the index knows it at once
      st.top.set(kind, n); st.back.set(low, ph); know(st, real, ph, keep);
      st.size++; st.last = ph; st.lastVal = real;
    }
    return ph;
  };
  let out = known(st, map, text), mark = null;
  const marks = () => mark || (mark = new RegExp(`⟦${tag}-(\\d+)⟧`, 'g'));
  if (held.length) out = unshield(st, map, out, held, marks(), other);
  out = hidden(st, map, valuesIn(out, put), put);
  return held.length ? out.replace(marks(), (m, k) => held[+k]) : out;
}

/* ---- what a chat hides (features/mask.js openMaskPanel) ---- */
// The kinds in the order its panel shows them: names and companies first, then the ways to reach someone, then the
// numbers; a kind the page does not know yet comes after these, by its name.
const KIND_ORDER = ['NAME', 'ORG', 'EMAIL', 'PHONE', 'IBAN', 'NUMBER', 'VAT', 'COMPANYNR', 'IP'];
const rankOfKind = k => { const i = KIND_ORDER.indexOf(k); return i < 0 ? KIND_ORDER.length : i; };
// The entries of a chat's map as the rows of its panel, { ph, kind, n, real, kept }: by kind, then by number (NAME-10
// after NAME-2). kept: the chat sends the value as it is (keep, in small letters, as maskWith gets it). An entry that
// hides nothing has no row: a placeholder that stands for itself (an export keeps one whose value the chat does not
// name), an empty value, a key that is no placeholder.
export function hiddenRows(map, keep = NO_KEEP) {
  const rows = [];
  for (const [ph, real] of Object.entries(map || {})) {
    const m = PH_KEY.exec(ph);
    if (m && typeof real === 'string' && real && !PH_WHOLE.test(real)) rows.push({ ph, kind: m[1], n: +m[2], real, kept: keep.has(real.toLowerCase()) });
  }
  return rows.sort((a, b) => rankOfKind(a.kind) - rankOfKind(b.kind) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || a.n - b.n);
}

/* ---- what a chat sent under the mask (features/mask.js openMaskPanel, What the model received) ---- */
// A request as its panel shows it: each message as its role and its text, in the shape the service takes it in
// (chat/formats: the blocks of anthropic, the parts of chat/completions, the input of responses). A picture or a file is
// its name in brackets, never what it holds: under the mask the page sends none (features/mask.js maskFiles puts a line
// in their place), and the panel must not be the place that shows their data. Of a large request only the last
// SENT_LAST messages, with how many came before (before), so that the panel stays light.
export const SENT_LAST = 20;
const PICTURE = new Set(['image', 'image_url', 'input_image']), FILE = new Set(['document', 'file', 'input_file']);
const fileName = p => p.filename || p.fileName || p.title || (p.file && p.file.filename) || '';
const partText = p => {
  if (typeof p === 'string') return p;
  if (Array.isArray(p)) return p.map(partText).filter(Boolean).join('\n\n');
  if (!p || typeof p !== 'object') return '';
  if (PICTURE.has(p.type)) return `[${fileName(p) || 'picture'}]`;
  if (FILE.has(p.type)) return `[${fileName(p) || 'file'}]`;
  if (typeof p.text === 'string') return p.text;
  if (p.content != null) return partText(p.content);
  // what a later round of a reply hands back: the output of a command, the command itself
  if (typeof p.output === 'string') return p.output;
  if (typeof p.arguments === 'string') return p.arguments;
  return p.input != null ? JSON.stringify(p.input) : '';
};
export function sentView(msgs, last = SENT_LAST) {
  const all = Array.isArray(msgs) ? msgs : [], shown = all.slice(Math.max(0, all.length - last));
  return { before: all.length - shown.length, messages: shown.map(m => ({ role: String((m && (m.role || m.type)) || ''), text: partText(m) })) };
}
