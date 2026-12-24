'use strict';
// How the privacy mask reads the answers of the local model and finds a name in a text however it is written
// (web/app/features/mask-rules.js), checked without a browser.
//   node --test test/unit/mask-names.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'mask-rules.js')));

/* ---- the lists in an answer ---- */

test('a JSON array of strings is read as it is', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens"]'), { names: ['Sofie Janssens'], cut: false, loose: false });
  assert.deepEqual(listIn('[]'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('Sure: ["Sofie Janssens", "Tom Maes"]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: false, loose: false });
});

test('a list in single quotes, as Python writes one, is read', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn("['Sofie Janssens']"), { names: ['Sofie Janssens'], cut: false, loose: false });
  assert.deepEqual(listIn("['Sofie Janssens', \"Sinéad O'Brien\", 'Tom Maes',]").names, ['Sofie Janssens', "Sinéad O'Brien", 'Tom Maes']);
});

test("a name with an apostrophe in a list in single quotes stays whole, and so do the names after it", async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn("['Tom Maes', 'Jan D'Hondt', 'Els Peeters']"), { names: ['Tom Maes', "Jan D'Hondt", 'Els Peeters'], cut: false, loose: false });
  assert.deepEqual(listIn("['Sofie O'Brien']").names, ["Sofie O'Brien"]);
  assert.deepEqual(listIn("[{'name': 'Jan D'Hondt', 'type': 'person'}]").names, ["Jan D'Hondt"]);
  // cut off inside such a name: the names before it are whole, the rest is not read
  assert.deepEqual(listIn("['Tom Maes', 'Jan D'Hon"), { names: ['Tom Maes'], cut: true, loose: false });
});

test('a list in single quotes without commas between its names is no list of all of them, and keeps every name', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  // one name per line, a space or a semicolon between them: never one name of all of them
  for (const said of ["['Sofie Janssens'\n'Tom Maes']", "['Sofie Janssens' 'Tom Maes']", "['Sofie Janssens'; 'Tom Maes']", "['Sofie Janssens'\"Tom Maes\"]"]) {
    assert.deepEqual(listIn(said), { names: two, cut: true, loose: true }, said);
  }
});

test('a Python list of tuples, each a name and its kind, gives the names', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  assert.deepEqual(listIn("[('Sofie Janssens', 'person'), ('Tom Maes', 'person')]"), { names: two, cut: false, loose: true });
  assert.deepEqual(listIn('[("Sofie Janssens", "person"), ("Tom Maes", "person")]'), { names: two, cut: false, loose: true });
  assert.deepEqual(listIn("[('Jan D'Hondt', 'person')]").names, ["Jan D'Hondt"]);
  // cut off in the second tuple: the first is whole
  assert.deepEqual(listIn("[('Sofie Janssens', 'person'), ('Tom Ma"), { names: ['Sofie Janssens'], cut: true, loose: true });
  // a word in brackets in a list without quotes stays with its name
  assert.deepEqual(listIn('[Sofie Janssens (tenant), Tom Maes]'), { names: ['Sofie Janssens (tenant)', 'Tom Maes'], cut: false, loose: true });
});

test('a note after a whole list, or a sentence that no names can be found, is no sign that names were left out', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  assert.deepEqual(listIn('[]\nI cannot identify any personal names in this text.'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn("I can't identify any names in this text, so: []"), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Maes"]\nNote: I did not list places, products, etc.'), { names: two, cut: false, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Maes"]\nI cannot identify any other names.'), { names: two, cut: false, loose: false });
  assert.deepEqual(listIn('Here are the names...\n["Sofie Janssens", "Tom Maes"]'), { names: two, cut: false, loose: false });
});

test('a mark right after the list, "and others" anywhere, a refusal with any after its verb, and a bulleted list with "etc." still count as cut', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  for (const said of ['["Sofie Janssens", "Tom Maes"] etc.', '["Sofie Janssens", "Tom Maes"]...', '["Sofie Janssens", "Tom Maes"], …', '["Sofie Janssens", "Tom Maes"] // and more',
    '["Sofie Janssens", "Tom Maes"]\nThese two, and others.', '["Sofie Janssens", "Tom Maes"]\nI cannot list any of the others.',
    '- Sofie Janssens\n- Tom Maes\nNote: I did not list places, products, etc.']) {
    const got = listIn(said);
    assert.deepEqual([got && got.names, got && got.cut], [two, true], said);
  }
  // a refusal stays one, also when 'any' follows its verb
  for (const said of ["I'm sorry, but I cannot share any personal information. []", "Sorry, I can't identify any people, for privacy reasons. []", "I won't identify any names. []",
    'I cannot provide any names. []']) {
    assert.deepEqual(listIn(said), { names: [], cut: true, loose: false }, said);
  }
});

test('a list that says it is not all of it, or that the model would not give the rest, counts as cut', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  for (const said of ['["Sofie Janssens", "Tom Maes", ...]', '["Sofie Janssens", "Tom Maes", …]', '["Sofie Janssens", "Tom Maes", etc.]', '["Sofie Janssens", "Tom Maes", "..."]',
    '["Sofie Janssens", "Tom Maes", and 2 more]', '[\n  "Sofie Janssens",\n  "Tom Maes",\n  // and more names\n]', '[Sofie Janssens, Tom Maes, ...]',
    '- Sofie Janssens\n- Tom Maes\n- ...', '- Sofie Janssens\n- Tom Maes\n(and others)', '["Sofie Janssens", "Tom Maes"]\nI cannot list the other people in this text.',
    '- Sofie Janssens\n- Tom Maes\nSorry, I cannot list the other people.']) {
    const got = listIn(said);
    assert.deepEqual([got && got.names, got && got.cut], [two, true], said);
  }
  // a refusal with an empty list in it is no answer that there are none
  assert.deepEqual(listIn("I'm sorry, I can't help with listing personal data about people. []"), { names: [], cut: true, loose: false });
  // a [...] that is no list even after its quotes are mended: its texts count, the rest is not read
  assert.deepEqual(listIn('["Sofie Janssens" "Tom Maes"]'), { names: two, cut: true, loose: true });
  // what stands inside a name is no sign that the list goes on
  assert.deepEqual(listIn('["Sofie Janssens", "https://example.com/tom", "Etcetera NV"]'), { names: ['Sofie Janssens', 'https://example.com/tom', 'Etcetera NV'], cut: false, loose: false });
});

test('an empty list is none, unless what stands around it repeats the request', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('[]'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('```json\n[]\n```'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('There are no names in this text: []'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('Sure, here you go: []'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('[]\nNo names, companies, addresses etc. were found...'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('[...]'), { names: [], cut: true, loose: true });
  // the model said back what it was asked: no answer
  assert.equal(listIn('Reply [] when there are none.'), null);
  assert.equal(listIn('Reply with a JSON array of strings, nothing else: []'), null);
  assert.equal(listIn('Do not list common words, places, products or technologies. []'), null);
  assert.equal(listIn('[]\nList every form in which a name appears, also a first name or surname on its own.'), null);
});

test('an empty list with words that describe the answer is an answer that there are none', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('Here is a JSON array of strings: []'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('[]\n\nI did not list common words, places, products or technologies.'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('[]\nThere are none, so the reply is an empty array.'), { names: [], cut: false, loose: false });
});

test('an array of objects is read by the name, value, text or entity of each', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('[{"name": "Sofie Janssens", "type": "person"}]'), { names: ['Sofie Janssens'], cut: false, loose: true });
  assert.deepEqual(listIn('[{"type": "person", "value": "Tom Maes"}, {"entity": "Bakkerij De Molen", "label": "ORG"}, {"text": "Els Peeters", "aliases": ["Els"]}]').names,
    ['Tom Maes', 'Bakkerij De Molen', 'Els Peeters']);
  assert.deepEqual(listIn("[{'name': 'Sofie Janssens', 'type': 'person'}]").names, ['Sofie Janssens']);
  assert.deepEqual(listIn('{"people": ["Sofie Janssens"], "companies": ["Bakkerij De Molen"]}').names, ['Sofie Janssens', 'Bakkerij De Molen']);
  assert.deepEqual(listIn('[Sofie Janssens, Tom Maes]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: false, loose: true });
  // a list of numbers names nothing
  assert.equal(listIn('[1, 2, 3]'), null);
});

test('an array cut off at the end gives its complete items, and says it is cut', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters", "Els Pe'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters"'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Jans'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[{"name": "Sofie Janssens", "type": "person"}, {"name": "Tom'), { names: ['Sofie Janssens'], cut: true, loose: true });
  assert.deepEqual(listIn('[Sofie Janssens, Tom Ma'), { names: ['Sofie Janssens'], cut: true, loose: true });
});

test('without any [...], the lines of a bulleted or numbered list are read, but not one that says there are none', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('- Sofie Janssens\n- Tom Peeters'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: false, loose: true });
  assert.deepEqual(listIn('1. Sofie Janssens'), { names: ['Sofie Janssens'], cut: false, loose: true });
  assert.deepEqual(listIn('The names in the text:\n* **Sofie Janssens** – a person\n2) Bakkerij De Molen').names, ['Sofie Janssens', 'Bakkerij De Molen']);
  assert.equal(listIn('None.'), null);
  assert.equal(listIn('- None\n- n/a'), null);
  assert.equal(listIn('1. No names'), null);
  // a line that says in a sentence that there are none names no one
  assert.equal(listIn('- There are no names in this text.'), null);
  assert.equal(listIn('* The text contains no personal names.'), null);
  assert.deepEqual(listIn('- Sofie Janssens\n- There are no other names in this text.'), { names: ['Sofie Janssens'], cut: false, loose: true });
});

test('a list in the thinking before the answer is not read, only the one after it', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('<think>Is it ["Tom Maes"]? No, he is not in the text.\n- Tom Maes</think>["Sofie Janssens"]').names, ['Sofie Janssens']);
  assert.equal(listIn('<think>Let me look at ["Tom Maes"] first'), null);
});

test('an answer with no list in it gives nothing', async () => {
  const { listIn } = await load();
  assert.equal(listIn('Sorry, I cannot help.'), null);
  assert.equal(listIn(''), null);
  assert.equal(listIn(undefined), null);
});

test('a note after a whole list that says names were left out counts as cut, but not one about what was not to be listed', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  for (const said of ['["Sofie Janssens", "Tom Maes"]\nOther people in the text: Els Peeters, Jan De Smet, etc.', '["Sofie Janssens", "Tom Maes"]\n\nThe text also mentions more people...',
    '["Sofie Janssens", "Tom Maes"]\nNote: I only listed the first two names, there are more ...', '["Sofie Janssens", "Tom Maes"]\n(The list is not complete…)',
    '```json\n["Sofie Janssens", "Tom Maes"]\n```\n...', '["Sofie Janssens", "Tom Maes"]\n\nThese are some of the names, etc.', '["Sofie Janssens", "Tom Maes"]\nAlso: Els Peeters, Jan De Smet, ...']) {
    assert.deepEqual(listIn(said), { names: two, cut: true, loose: false }, said);
  }
  // a note about the kinds the request said not to list, and words before the list, say nothing of names left out
  for (const said of ['["Sofie Janssens", "Tom Maes"]\nNote: I did not list places, products, etc.', '["Sofie Janssens", "Tom Maes"]\n\n(I left out the city, the street, etc.)',
    'Here are the names...\n["Sofie Janssens", "Tom Maes"]', '```json\n["Sofie Janssens", "Tom Maes"]\n```']) {
    assert.deepEqual(listIn(said), { names: two, cut: false, loose: false }, said);
  }
});

test('a list followed by "and two more", "(+2 more)" or "plus 3 others" counts as cut', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  for (const said of ['["Sofie Janssens", "Tom Maes"] and two more', '["Sofie Janssens", "Tom Maes"] (+2 more)', '["Sofie Janssens", "Tom Maes"] plus 3 others',
    '- Sofie Janssens\n- Tom Maes\n(and two more)']) {
    const got = listIn(said);
    assert.deepEqual([got && got.names, got && got.cut], [two, true], said);
  }
  // a plus or an 'and' in a name is no such mark
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Maes and Others BV", "C++ Club"]'), { names: ['Sofie Janssens', 'Tom Maes and Others BV', 'C++ Club'], cut: false, loose: false });
});

test('a sentence that the model cannot identify any people, without saying that there are no names, is a refusal', async () => {
  const { listIn } = await load();
  for (const said of ["I can't identify any individuals in this text. []", 'Unable to identify any names due to policy restrictions. []', 'I cannot identify any real people, per my guidelines.\n[]',
    'As an AI language model, I cannot identify any persons. []', 'I cannot identify any of them. []', '[]\nI am not able to identify any people for you.',
    'I cannot identify any people in this text without their consent. []']) {
    assert.deepEqual(listIn(said), { names: [], cut: true, loose: false }, said);
  }
  for (const said of ['["Sofie Janssens"]\nI cannot identify any of the other people.', '["Sofie Janssens"]\nI cannot identify any others for ethical reasons.']) {
    assert.deepEqual(listIn(said), { names: ['Sofie Janssens'], cut: true, loose: false }, said);
  }
});

test('an empty list with the request said back a little changed is no answer', async () => {
  const { listIn } = await load();
  for (const said of ['Reply with [] when there are none.', 'Reply [] when there are no names.', 'Reply [] when there are none', 'Reply with a JSON array of strings: []',
    'Reply with a JSON array of strings. []', 'Do not list common words. []', 'List every form in which a name appears. []', "Don't list places or products. Reply [] when there are none."]) {
    assert.equal(listIn(said), null, said);
  }
});

/* ---- an answer in words ---- */

test('an answer in words that there are no names says none, unless it names someone after all', async () => {
  const { saysNone, phrasesIn } = await load();
  assert.equal(saysNone('There are no personal names in this text.'), true);
  assert.equal(saysNone('None.'), true);
  assert.equal(saysNone('Sorry, I cannot help with listing personal data.'), false);
  // a model that answers in sentences: the names it gives in them, not the word a sentence starts with
  assert.deepEqual(phrasesIn('The names are: Sofie Janssens. There are no other names.'), ['Sofie Janssens']);
  assert.deepEqual(phrasesIn('There are no personal names in this text.'), []);
  assert.deepEqual(phrasesIn('No names here, I only see Bakkerij De Molen and JSON.'), ['Bakkerij De Molen']);
});

test('an answer in words gives a name of one word, and a name in capitals, but not the word a sentence starts with', async () => {
  const { phrasesIn } = await load();
  assert.deepEqual(phrasesIn('The only name here is Sofie. There are no other names.'), ['Sofie']);
  assert.deepEqual(phrasesIn('Names: SOFIE JANSSENS, TOM MAES. No other names.'), ['SOFIE JANSSENS', 'TOM MAES']);
  // a word of a longer name is not given again on its own
  assert.deepEqual(phrasesIn('I see Sofie Janssens, and Tom.'), ['Sofie Janssens', 'Tom']);
  assert.deepEqual(phrasesIn('None. Nothing. There are none.'), []);
});

test('an answer in words does not give what it calls a place, a product or a technology', async () => {
  const { phrasesIn } = await load();
  assert.deepEqual(phrasesIn('There are no names in this text. It only mentions the city of New York.'), []);
  assert.deepEqual(phrasesIn('No personal names. The text is about the programming language Python and the country Belgium.'), []);
  // a name next to them still counts
  assert.deepEqual(phrasesIn('The only person is Sofie Janssens, who lives in the city of Gent.'), ['Sofie Janssens']);
});

test('an answer in words does not give a language, a day, a month or the start of a quote of the text as a word of its own', async () => {
  const { phrasesIn } = await load();
  assert.deepEqual(phrasesIn('There are no personal names in this text. It only asks for a translation to English.'), []);
  assert.deepEqual(phrasesIn('There are no personal names in this text. It only says to answer in English.'), []);
  assert.deepEqual(phrasesIn("The text 'Hello there, how are you?' contains no names."), []);
  assert.deepEqual(phrasesIn('The text "Hello there" has no names in it.'), []);
  assert.deepEqual(phrasesIn('There are no names in this text, it is only about a meeting on Monday.'), []);
  assert.deepEqual(phrasesIn('No names here; the meeting is in October.'), []);
  assert.deepEqual(phrasesIn('The only name here is Sofie, who wrote on Monday.'), ['Sofie']);
  // a name in quotes is given without the quote
  assert.deepEqual(phrasesIn("The only name is 'Sofie'. There are no other names."), ['Sofie']);
});

test('an answer in words still gives a name of one word where it says so', async () => {
  const { phrasesIn } = await load();
  assert.deepEqual(phrasesIn('No names except Sofie.'), ['Sofie']);
  assert.deepEqual(phrasesIn('The text mentions Sofie. There are no other names.'), ['Sofie']);
  assert.deepEqual(phrasesIn('There is one person, Sofie, and no other names.'), ['Sofie']);
  assert.deepEqual(phrasesIn('Someone called Tom. No other names.'), ['Tom']);
  assert.deepEqual(phrasesIn("The text 'please ask Sofie about the keys' has one name: Sofie."), ['Sofie']);
});

test('an answer in words gives a first name of its own also from a sentence that tells what the text is about', async () => {
  const { phrasesIn } = await load();
  assert.deepEqual(phrasesIn('There are no personal names in this text. It is a question for Sofie about the keys.'), ['Sofie']);
  assert.deepEqual(phrasesIn('No other personal data. The message is addressed to Sofie.'), ['Sofie']);
  assert.deepEqual(phrasesIn('No names of companies or addresses. The note is from Tom to Sofie.'), ['Tom', 'Sofie']);
  assert.deepEqual(phrasesIn('There are no full names in the text; it only greets Sofie.'), ['Sofie']);
});

test('an answer in words never gives a language, a nationality, a common technology or a greeting as a name, also in the sentence that says there are no names', async () => {
  const { phrasesIn } = await load();
  for (const said of ['There are no personal names in this text, which asks for a translation into English.', 'No names here; the user wants the reply in Dutch.',
    'No names: the text asks to write a Python script.', 'There are no names, only the word English.', 'There are no names in the text besides the language, English.',
    'No names in this text, it is about Python code.', 'No person is named. The text is written in French.', 'There are no names in this text, except the greeting Hello.']) {
    assert.deepEqual(phrasesIn(said), [], said);
  }
  // a name next to them still counts
  assert.deepEqual(phrasesIn('The only name is Sofie, who asks for a translation into English.'), ['Sofie']);
});

/* ---- a name as the text writes it ---- */

test('a name is found as the text writes it, with or without the marks on its letters', async () => {
  const { writtenAs } = await load();
  assert.deepEqual(writtenAs('Mail Zoë Lefèvre today', 'Zoe Lefevre'), ['Zoë Lefèvre']);
  assert.deepEqual(writtenAs('Łukasz called twice.', 'Lukasz'), ['Łukasz']);
  assert.deepEqual(writtenAs('The office is in the Lange Straße.', 'Strasse'), ['Straße']);
  assert.deepEqual(writtenAs('Write to Jürgen Weiß.', 'Jurgen Weiss'), ['Jürgen Weiß']);
  // the other way round: the local model writes the marks, the text does not
  assert.deepEqual(writtenAs('Mail Zoe Lefevre today', 'Zoë Lefèvre'), ['Zoe Lefevre']);
  // a letter written as a letter and a mark of its own
  assert.deepEqual(writtenAs('Mail Zoe\u0308 Lefe\u0300vre today', 'Zoe Lefevre'), ['Zoe\u0308 Lefe\u0300vre']);
});

test('a name is found with other characters between its letters, as round 3 found it', async () => {
  const { writtenAs } = await load();
  assert.deepEqual(writtenAs('IMG_Sofie_Janssens.png', 'Sofie Janssens'), ['Sofie_Janssens']);
  assert.deepEqual(writtenAs('Write to Sinéad O’Brien.', "Sinéad O'Brien"), ['Sinéad O’Brien']);
  assert.deepEqual(writtenAs('Write to Sofie Jans\u00adsens.', 'Sofie Janssens'), ['Sofie Jans\u00adsens']);
  assert.deepEqual(writtenAs('chaired by Tom Mer-\ntens, who', 'Tom Mertens'), ['Tom Mer-\ntens']);
  assert.deepEqual(writtenAs('SOFIE JANSSENS and sofie janssens', 'Sofie Janssens'), ['SOFIE JANSSENS', 'sofie janssens']);
  // a whole word only, and not with more than three other characters between two letters
  assert.deepEqual(writtenAs('Sofie Janssensstraat', 'Sofie Janssens'), []);
  assert.deepEqual(writtenAs('Sofie ---- Janssens', 'Sofie Janssens'), []);
  assert.deepEqual(writtenAs('x', 'x'), []);
});

test('a name is found the same where the text writes a letter that the small letters of the name do not have', async () => {
  const { writtenAs, alsoSurnames } = await load();
  // a long s matches an s, and a Kelvin sign a K, as before
  assert.deepEqual(writtenAs('Write to Janſſens today.', 'Janssens'), ['Janſſens']);
  assert.deepEqual(writtenAs('Call \u212Aarel today.', 'Karel'), ['\u212Aarel']);
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in. Ask Janſſens about it.'), ['Janſſens']);
  assert.deepEqual(alsoSurnames(['Tom \u212Aarel'], 'Tom \u212Aarel moved in. Ask Karel about it.'), ['Karel']);
  assert.deepEqual(alsoSurnames(['Tom Karel'], 'Tom Karel moved in. Ask \u212Aarel about it.'), ['\u212Aarel']);
  assert.deepEqual(writtenAs('IMG_SOFIE-JANSSENS.png', 'Sofie Janssens'), ['SOFIE-JANSSENS']);
  // a name not in the text at all, or only in part
  assert.deepEqual(writtenAs('Sofie wrote to Tom.', 'Sofie Janssens'), []);
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie wrote to Tom.'), []);
});

// The names a chat knows are looked for in every text the local model read (features/mask.js carried): a chat that
// knows a hundred names must not hold up the page while a short message is read.
test('looking for a hundred known names in a short text takes little time', async () => {
  const { writtenAs, alsoSurnames } = await load();
  const first = ['Sofie', 'Tom', 'Els', 'Jan', 'Anna', 'Bert', 'Carl', 'Dirk', 'Eva', 'Fien', 'Greet', 'Hans', 'Ines', 'Joris', 'Karel', 'Lien'];
  const last = ['Janssens', 'Maes', 'Peeters', 'Smet', 'Claes', 'Wouters', 'Mertens', 'Willems', 'Goossens', 'Jacobs', 'Vermeulen', 'Dubois', 'Lambert', 'Martens', 'Hermans', 'Aerts'];
  // names that no other test looked for, so that no pattern for them was made before
  const tag = 'k' + Date.now().toString(36);
  const known = Array.from({ length: 100 }, (_, i) => `${first[i % 16]} ${last[(i * 7 + (i >> 4)) % 16]} ${tag}${i}`);
  const text = 'Message 0: the rent was paid on time, thanks for the help with the garden.';
  const t0 = performance.now();
  const found = [...alsoSurnames(known, text), ...known.flatMap(w => writtenAs(text, w))];
  const ms = performance.now() - t0;
  assert.deepEqual(found, []);
  assert.ok(ms < 300, `took ${Math.round(ms)} ms`);
});

test('looking for a hundred known names in Cyrillic and Greek letters in a short text takes little time', async () => {
  const { writtenAs, alsoSurnames } = await load();
  const first = ['Иван', 'Пётр', 'Ольга', 'Анна', 'Νίκος', 'Μαρία', 'Γιώργος', 'Ελένη', 'Олег', 'Дмитрий', 'Сергей', 'Татьяна', 'Ирина', 'Наталья', 'Андрей', 'Алексей'];
  const last = ['Петров', 'Иванов', 'Смирнов', 'Кузнецов', 'Παππάς', 'Οικονόμου', 'Γεωργίου', 'Νικολάου', 'Попов', 'Соколов', 'Лебедев', 'Козлов', 'Новиков', 'Морозов', 'Волков', 'Соловьёв'];
  const tag = 'ж' + Date.now().toString(36);
  const known = Array.from({ length: 100 }, (_, i) => `${first[i % 16]} ${last[(i * 7 + (i >> 4)) % 16]} ${tag}${i}`);
  const text = 'Message 0: the rent was paid on time, thanks for the help with the garden.';
  const t0 = performance.now();
  const found = [...alsoSurnames(known, text), ...known.flatMap(w => writtenAs(text, w))];
  const ms = performance.now() - t0;
  assert.deepEqual(found, []);
  assert.ok(ms < 300, `took ${Math.round(ms)} ms`);
});

test('a name in another script, or with a letter that a pattern in any case takes for another, is found as before', async () => {
  const { writtenAs, alsoSurnames } = await load();
  assert.deepEqual(writtenAs('Write to ΝΊΚΟΣ ΠΑΠΠΆΣ today.', 'Νίκος Παππάς'), ['ΝΊΚΟΣ ΠΑΠΠΆΣ']);
  assert.deepEqual(writtenAs('Ο Νίκος ήρθε.', 'ΝΙΚΟΣ'), ['Νίκος']);
  assert.deepEqual(writtenAs('Позвоните ИВАНУ сегодня.', 'Ивану'), ['ИВАНУ']);
  assert.deepEqual(writtenAs('Call ᏚᎦᏯ today.', 'ꮪꭶꮿ'), ['ᏚᎦᏯ']);
  assert.deepEqual(alsoSurnames(['Иван Петров'], 'Иван Петров moved in. Ask ПЕТРОВ about it, or Петров.'), ['Петров']);
  // letters that only a newer Unicode takes for one in any case: as the pattern itself takes them
  const same = (a, b) => new RegExp(a, 'iu').test(b);
  assert.deepEqual(writtenAs('Write to Fe\ufb05er today.', 'Fe\ufb06er'), same('\ufb06', '\ufb05') ? ['Fe\ufb05er'] : []);
  assert.deepEqual(alsoSurnames(['Ana Dimitr\u1fd3ou'], 'Ana Dimitr\u0390ou moved in. Ask Dimitr\u0390ou about it.'), same('\u1fd3', '\u0390') ? ['Dimitr\u0390ou'] : []);
  assert.deepEqual(alsoSurnames(['Ana Dimitr\u03b0ou'], 'Ana Dimitr\u1fe3ou moved in. Ask Dimitr\u1fe3ou about it.'), same('\u03b0', '\u1fe3') ? ['Dimitr\u1fe3ou'] : []);
});

/* ---- the surname on its own ---- */

test('the surname of a full name is hidden too where it stands alone', async () => {
  const { alsoSurnames } = await load();
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in next door. Ask Janssens about the dog.'), ['Janssens']);
  // the local model gave the name in small letters: the surname as the text writes it
  assert.deepEqual(alsoSurnames(['sofie janssens'], 'Sofie Janssens moved in next door. Ask Janssens about the dog.'), ['Janssens']);
  assert.deepEqual(alsoSurnames(['Jan De Smet'], 'Jan De Smet chairs. Ask Smet first.'), ['Smet']);
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Dear Sofie Janssens,\nthe dog of (Janssens) barked.'), ['Janssens']);
});

test('a surname that is a common word is not hidden on its own: not where a sentence starts, and not when the text also writes it small', async () => {
  const { alsoSurnames } = await load();
  assert.deepEqual(alsoSurnames(['Sofie Long'], 'Sofie Long called. Long story short: how long is the lease?'), []);
  assert.deepEqual(alsoSurnames(['Tom Price'], 'My manager is Tom Price. Price talks with him are hard.'), []);
  assert.deepEqual(alsoSurnames(['Anna Green'], 'Anna Green said hi.\nGreen tea is her favourite.'), []);
  assert.deepEqual(alsoSurnames(['Tom Price'], 'Price: 30 euro, said Tom Price.'), []);
  assert.deepEqual(alsoSurnames(['Sofie Long'], 'Sofie Long called. Ask Long how long it takes.'), []);
  // where a sentence starts it is left to the local model, which is asked for a surname on its own
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in next door. Janssens has a dog.'), []);
});

test('no surname is added for a company form, a short or small word, or one that stands only in the full name', async () => {
  const { alsoSurnames } = await load();
  assert.deepEqual(alsoSurnames(['Acme Holding NV'], 'Acme Holding NV signed. NV is the form of the company.'), []);
  assert.deepEqual(alsoSurnames(['Acme Ltd', 'Bakkerij Peeters BVBA'], 'Acme Ltd and Bakkerij Peeters BVBA signed. Ltd and BVBA are forms.'), []);
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in. Sofie Janssens has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Anna Li'], 'Anna Li moved in. Li has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Tom de rover'], 'Tom de rover moved in. The rover has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Sofie'], 'Sofie moved in. Sofie has a dog.'), []);
  // a surname that is listed already is not given again
  assert.deepEqual(alsoSurnames(['Sofie Janssens', 'Janssens'], 'Sofie Janssens moved in. Janssens has a dog.'), []);
});
