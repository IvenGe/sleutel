// What the privacy mask asks the local model and reads in its answer (its list of names, in every shape it gives one),
// and where a name stands in a text however the text writes it. No imports and no page: test/unit/mask-names.test.js runs it.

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
