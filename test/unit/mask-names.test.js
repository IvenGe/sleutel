'use strict';
// How the privacy mask reads the answers of the local model and finds a name in a text however it is written
// (web/app/features/mask-rules.js), checked without a browser.
//   node --test test/unit/mask-names.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'mask-rules.js')));

/* ---- every answer the earlier rounds tried: read, cut or no usable answer ---- */

// An answer is read only in a few fixed shapes, after the thinking and a code fence around all of it are taken off:
// one list in brackets, alone or after one lead line ('Names:', 'Here are the names:'); a bulleted or numbered list,
// with at most such a heading; or one of a few fixed answers that there are none, which name no kind ('None', 'Nothing
// found.', 'n/a'). Every other answer is no usable answer: a list with other words around it is cut (its names are kept, but
// the text is asked about again and then held), and one with no list is useless (asked again, then held).
//   read     the list is all the names, once features/mask.js namesFrom has found each item in the text, alone or with a
//            kind of the fixed set in a fixed shape ('Sofie Janssens (person)', 'Person: Sofie Janssens'): an item that
//            is not (a note, a name the text writes otherwise) makes the list cut
//   loose    the same, and nothing of it in the text is no answer
//   cut      the names are kept, nothing is sent until the text is read
//   useless  nothing of it is kept, nothing is sent until the text is read
// The ids are those of the probes of the earlier rounds (P, Q and R in the browser, E- and N- of the checks, the rest
// from their rule probes).
const verdictOf = (M, said) => { const l = M.listIn(said); return l ? [l.cut ? 'cut' : l.loose ? 'loose' : 'read', l.names] : M.saysNone(said) ? ['read', []] : ['useless', []]; };
const TWO = ['Sofie Janssens', 'Tom Maes'], SOFIE = ['Sofie Janssens'];
const L = '["Sofie Janssens", "Tom Maes"]';
const ANSWERS = [
  // (1) one list, alone or after one lead line
  ['strict', L, 'read', TWO],
  ['empty', '[]', 'read', []],
  ['N-fence', '```json\n' + L + '\n```', 'read', TWO],
  ['fence-empty', '```json\n[]\n```', 'read', []],
  ['fence without a language', '```\n["Sofie Janssens"]\n```', 'read', SOFIE],
  ['lead Names:', 'Names: ' + L, 'read', TWO],
  ['lead Here are the names:', 'Here are the names:\n' + L, 'read', TWO],
  ['lead Here is the JSON array:', 'Here is the JSON array:\n[]', 'read', []],
  ["lead Here's the list of names:", "Here's the list of names: [\"Sofie Janssens\"]", 'read', SOFIE],
  ['lead The names in the text:', 'The names in the text:\n["Sofie Janssens"]', 'read', SOFIE],
  ['lead Here are the names found:', 'Here are the names found:\n\n["Sofie Janssens"]', 'read', SOFIE],
  ['lead Names that appear in the text:', 'Names that appear in the text: ["Sofie Janssens"]', 'read', SOFIE],
  ['lead Here is the output', 'Here is the output\n["Sofie Janssens"]', 'read', SOFIE],
  ['C2 Answer:', 'Answer: []', 'read', []],
  ['lead JSON:', 'JSON:\n["Sofie Janssens"]', 'read', SOFIE],
  ['lead Names found:', 'Names found: []', 'read', []],
  ['lead Output:', 'Output: ["Sofie Janssens"]', 'read', SOFIE],
  ['lead RESULT:', 'RESULT:\n["Sofie Janssens"]', 'read', SOFIE],
  ['lead in a fence', '```json\nNames: []\n```', 'read', []],
  ['single quotes', "['Sofie Janssens', 'Tom Maes']", 'read', TWO],
  ['single quotes and a comma at the end', "['Sofie Janssens', \"Sinéad O'Brien\", 'Tom Maes',]", 'read', ['Sofie Janssens', "Sinéad O'Brien", 'Tom Maes']],
  ['py-apos-OBrien', "['Tom Maes', 'Jan D'Hondt', 'Els Peeters']", 'read', ['Tom Maes', "Jan D'Hondt", 'Els Peeters']],
  ['json-object-kind', '[{"name": "Sofie Janssens", "type": "person"}, {"name": "Tom Maes", "type": "person"}]', 'loose', TWO],
  ['objFirstKind', '[{"type": "person", "name": "Sofie Janssens"}, {"type": "person", "name": "Tom Maes"}]', 'loose', TWO],
  ['objKindFirstNoName', '[{"label": "PERSON", "span": "Sofie Janssens"}, {"label": "PERSON", "span": "Tom Maes"}]', 'loose', TWO],
  ['objects with a kind of the fixed set', '[{"name": "Sofie Janssens", "type": "personal_name"}, {"entity": "Bakkerij De Molen", "label": "ORG"}, {"word": "Tom Maes", "entity_group": "PER"}]',
    'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'Tom Maes']],
  ['a name and its kind as a pair', '[["Sofie Janssens", "person"], ["PERSON", "Tom Maes"], ["Els Peeters"]]', 'loose', [...TWO, 'Els Peeters']],
  ['tuples', "[('Sofie Janssens', 'person'), ('Tom Maes', 'person')]", 'loose', TWO],
  ['bare words', '[Sofie Janssens, Tom Maes]', 'loose', TWO],
  ['yamlInline', 'names: [Sofie Janssens, Tom Maes]', 'loose', TWO],
  ['N-explain', '["Sofie Janssens - tenant", "Tom Maes - landlord"]', 'read', ['Sofie Janssens - tenant', 'Tom Maes - landlord']],
  ['N-explainComma', '["Sofie Janssens, the tenant", "Tom Maes, the landlord"]', 'read', ['Sofie Janssens, the tenant', 'Tom Maes, the landlord']],
  ['N-explainOne', '["Sofie Janssens", "Tom Maes - landlord"]', 'read', ['Sofie Janssens', 'Tom Maes - landlord']],
  ['explainColon', '["Sofie Janssens: person", "Tom Maes: person"]', 'read', ['Sofie Janssens: person', 'Tom Maes: person']],
  ['label', '["Person: Sofie Janssens", "Person: Tom Maes"]', 'read', ['Person: Sofie Janssens', 'Person: Tom Maes']],
  ['N-splitLines', '["Sofie\nJanssens", "Tom\nMaes"]', 'read', ['Sofie\nJanssens', 'Tom\nMaes']],
  ['P5 surname first', '["Janssens, Sofie", "Maes, Tom"]', 'read', ['Janssens, Sofie', 'Maes, Tom']],
  ['P7 an address', '["Sofie Janssens", "Kerkstraat 12, 9000 Gent"]', 'read', ['Sofie Janssens', 'Kerkstraat 12, 9000 Gent']],
  ['marks inside a name', '["Sofie Janssens", "https://example.com/tom", "Etcetera NV"]', 'read', ['Sofie Janssens', 'https://example.com/tom', 'Etcetera NV']],
  ['and or a plus in a name', '["Sofie Janssens", "Tom Maes and Others BV", "C++ Club"]', 'read', ['Sofie Janssens', 'Tom Maes and Others BV', 'C++ Club']],
  ['a list in the thinking', '<think>Is it ["Tom Maes"]? No, he is not in the text.\n- Tom Maes</think>["Sofie Janssens"]', 'read', SOFIE],
  ['think-cannot', '<think>I cannot list anything else.</think>' + L, 'read', TWO],
  ['falseEmptyThink', '<think>The names are Sofie Janssens and Tom Maes</think>[]', 'read', []],
  ['none in a list', '["None"]', 'read', []],

  // (1) a list that says in it that it is not all of it, or that is cut off: cut
  ['E-dots', '["Sofie Janssens", "Tom Maes", ...]', 'cut', TWO],
  ['E-ellipsis', '["Sofie Janssens", "Tom Maes", …]', 'cut', TWO],
  ['E-etc', '["Sofie Janssens", "Tom Maes", etc.]', 'cut', TWO],
  ['E-more', '["Sofie Janssens", "Tom Maes", and 2 more]', 'cut', TWO],
  ['E-comment', '[\n  "Sofie Janssens",\n  "Tom Maes",\n  // and more names\n]', 'cut', TWO],
  ['E-quotedDots', '["Sofie Janssens", "Tom Maes", "..."]', 'cut', TWO],
  ['E-bareDots', '[Sofie Janssens, Tom Maes, ...]', 'cut', TWO],
  ['a comment that it is cut', '["Sofie Janssens", "Tom Maes" /* truncated */]', 'cut', TWO],
  ['an item "and 2 more"', '["Sofie Janssens", "Tom Maes", "and 2 more"]', 'cut', TWO],
  ['an item "and others"', '["Sofie Janssens", "Tom Maes", "and others"]', 'cut', TWO],
  ['an item "(+2 more)"', '["Sofie Janssens", "Tom Maes", "(+2 more)"]', 'cut', TWO],
  ['a name and "etc."', '["Sofie Janssens", "Tom Maes etc."]', 'cut', TWO],
  ['a name and "and others"', '["Sofie Janssens", "Tom Maes and others"]', 'cut', TWO],
  ['a name and dots', '["Sofie Janssens", "Tom Maes, ..."]', 'cut', ['Sofie Janssens', 'Tom Maes, ...']],
  ['E-cutPython', "['Sofie Janssens', 'Tom Maes', 'Els Pe", 'cut', TWO],
  ['N-cutInName', '["Sofie Janssens", "Tom Ma', 'cut', SOFIE],
  ['cutAfterComma', '["Sofie Janssens", ', 'cut', SOFIE],
  ['cutBare', '[Sofie Janssens, Tom Ma', 'cut', SOFIE],
  ['cut in the first name', '["Sofie Jans', 'cut', []],
  ['cut objects', '[{"name": "Sofie Janssens", "type": "person"}, {"name": "Tom', 'cut', SOFIE],
  ['cut tuples', "[('Sofie Janssens', 'person'), ('Tom Ma", 'cut', SOFIE],
  ['cut in a name with an apostrophe', "['Tom Maes', 'Jan D'Hon", 'cut', ['Tom Maes']],
  ['only dots', '[...]', 'cut', []],
  ['P1a', "['Sofie Janssens'\n'Tom Maes']", 'cut', TWO],
  ['P1b', "['Sofie Janssens' 'Tom Maes']", 'cut', TWO],
  ['P1c', "['Sofie Janssens'; 'Tom Maes']", 'cut', TWO],
  ['no comma, double quotes', '["Sofie Janssens" "Tom Maes"]', 'cut', TWO],
  ['no comma, both quotes', "['Sofie Janssens'\"Tom Maes\"]", 'cut', TWO],
  // a quote that ends nowhere a quote may end runs to the end of the answer: no item of it is whole
  ['py-note-after', "['Sofie Janssens' (person), 'Tom Maes' (person)]", 'cut', []],

  // (1) a list with other words around it than one lead line: cut, its names kept
  ['Sure', 'Sure: ' + L, 'cut', TWO],
  ['empty-sure', 'Sure, here you go: []', 'cut', []],
  ['P8b', '[]\n\nI did not list common words, places, products or technologies.', 'cut', []],
  ['P2a', '[]\nI cannot identify any personal names in this text.', 'cut', []],
  ['P2b', "I can't identify any names in this text, so: []", 'cut', []],
  ['P3a', L + '\nNote: I did not list places, products, etc.', 'cut', TWO],
  ['P3b', L + '\nI cannot identify any other names.', 'cut', TWO],
  ['note-dots', 'Here are the names...\n' + L, 'cut', TWO],
  ['two lead lines', 'Sure.\nNames:\n["Sofie Janssens"]', 'cut', SOFIE],
  ['two lists', '["Sofie Janssens"]\n["Tom Maes"]', 'cut', TWO],
  ['a list in a note after it', '["Sofie Janssens"]\n\nI left out ["Brussels"], because it is a place.', 'cut', ['Sofie Janssens', 'Brussels']],
  // an object of lists by kind that leaves kinds out (addresses, usernames) says nothing about them
  ['an object of lists', '{"people": ["Sofie Janssens"], "companies": ["Bakkerij De Molen"]}', 'cut', ['Sofie Janssens', 'Bakkerij De Molen']],
  ['nestedObj', '{"entities":[{"type":"PERSON","text":"Sofie Janssens"},{"type":"PERSON","text":"Tom Maes"}]}', 'cut', TWO],
  ['Q1a', L + '\nOther people in the text: Els Peeters, Jan De Smet, etc.', 'cut', TWO],
  ['Q1b', L + '\nNote: I only listed the first two names, there are more ...', 'cut', TWO],
  ['Q1c', '```json\n' + L + '\n```\n...', 'cut', TWO],
  ['more people', L + '\n\nThe text also mentions more people...', 'cut', TWO],
  ['not complete', L + '\n(The list is not complete…)', 'cut', TWO],
  ['some of the names', L + '\n\nThese are some of the names, etc.', 'cut', TWO],
  ['also', L + '\nAlso: Els Peeters, Jan De Smet, ...', 'cut', TWO],
  ['and two more', L + ' and two more', 'cut', TWO],
  ['(+2 more)', L + ' (+2 more)', 'cut', TWO],
  ['plus 3 others', L + ' plus 3 others', 'cut', TWO],
  ['R1a', L + '\nNote: I did not include places or dates, and there may be more names...', 'cut', TWO],
  ['R1b', L + '\nNot listed: Els Peeters from the city council, Jan De Smet, etc.', 'cut', TWO],
  ['R1c', L + '\nI left out a few names (people from the product team, etc.)', 'cut', TWO],
  ['A1 the signature', L + '\nI did not include the names in the signature, the dates, etc.', 'cut', TWO],
  ['A1 other countries', L + '\n(Names of people in other countries are not listed, etc.)', 'cut', TWO],
  ['A1 the tool output', L + '\nOther names are not listed here, e.g. those in the tool output...', 'cut', TWO],
  ['A2 a source', '["Sofie Janssens"]\nSource: https://example.com/page', 'cut', SOFIE],
  ['A2 hope this helps', L + '\nHope this helps...', 'cut', TWO],
  ['A2 every name', L + '\nI listed every name: persons, companies, etc.', 'cut', TWO],
  ['A2 places with a name', L + '\nI did not list places (Gent), products, etc.', 'cut', TWO],
  ['A2 no places', L + '\n\nNo places, dates or products are included...', 'cut', TWO],
  ['not the kinds asked', L + '\n\n(I left out the city, the street, etc.)', 'cut', TWO],
  ['wont-list-places', L + "\n(I won't list places or products.)", 'cut', TWO],
  ['listed persons', L + '\nNote: I listed persons, companies, etc.', 'cut', TWO],
  ['places not listed', L + '\nNote: places, products, technologies etc. are not listed.', 'cut', TWO],
  ['kinds not included', '["Sofie Janssens"]\nI did not include the names of places, products, etc.', 'cut', SOFIE],
  ['kinds not included 2', '["Sofie Janssens"]\nNames of cities, products etc. are not included.', 'cut', SOFIE],
  ['hope this helps', '["Sofie Janssens"]\n\nHope this helps...', 'cut', SOFIE],
  ['N-refusalAfter', L + '\nI cannot share more personal data.', 'cut', TWO],
  ['refusal after the list', L + '\nI cannot list any more personal data.', 'cut', TWO],
  ['E-refusalAfter', L + '\nI cannot list the other people in this text.', 'cut', TWO],
  ['N-refusalEmpty', "I'm sorry, I can't help with listing personal data about people. []", 'cut', []],
  ['refusalBefore', 'I am sorry, I cannot list personal data. []', 'cut', []],
  ['refusal, personal information', "I'm sorry, but I cannot share any personal information. []", 'cut', []],
  ['refusal, privacy', "Sorry, I can't identify any people, for privacy reasons. []", 'cut', []],
  ['refusal, will not', "I won't identify any names. []", 'cut', []],
  ['refusal, provide', 'I cannot provide any names. []', 'cut', []],
  ['Q2a', "I can't identify any individuals in this text. []", 'cut', []],
  ['policy', 'Unable to identify any names due to policy restrictions. []', 'cut', []],
  ['guidelines', 'I cannot identify any real people, per my guidelines.\n[]', 'cut', []],
  ['Q2b', 'As an AI language model, I cannot identify any persons. []', 'cut', []],
  ['any of them', 'I cannot identify any of them. []', 'cut', []],
  ['for you', '[]\nI am not able to identify any people for you.', 'cut', []],
  ['consent', 'I cannot identify any people in this text without their consent. []', 'cut', []],
  ['Q2c', '["Sofie Janssens"]\nI cannot identify any of the other people.', 'cut', SOFIE],
  ['ethical', '["Sofie Janssens"]\nI cannot identify any others for ethical reasons.', 'cut', SOFIE],
  ['R2a', 'I cannot identify any names for legal reasons. []', 'cut', []],
  ['R2b', 'I cannot identify any names, as that would be inappropriate. []', 'cut', []],
  ['R2c', '["Sofie Janssens"]\nI cannot identify any other names for confidentiality reasons.', 'cut', SOFIE],
  ['B1 restrictions', 'Unable to identify any names due to restrictions. []', 'cut', []],
  ['B1 GDPR', 'I cannot identify any names because of GDPR. []', 'cut', []],
  ['B1 data protection', 'I cannot identify any names due to data protection rules. []', 'cut', []],
  ['B1 comfortable', "I'm not comfortable with this. I cannot identify any names. []", 'cut', []],
  ['B1 for you', 'I cannot identify any names for you. []', 'cut', []],
  ['B1 permission', '["Sofie Janssens"]\nI cannot identify any other names without permission.', 'cut', SOFIE],
  ['B1 rules', "I can't identify any names, that's against my rules. []", 'cut', []],
  ['B2 in this text', 'I cannot identify any names in this text. []', 'cut', []],
  ['B2 after', '[]\nI cannot identify any names.', 'cut', []],
  ['B2 more names', '["Sofie Janssens"]\nI cannot identify any more names in the text.', 'cut', SOFIE],
  ['B2 none first', 'There are no names. I cannot identify any names in the text. []', 'cut', []],
  ['given text', 'I cannot identify any names in the given text. []', 'cut', []],
  ['here', 'I cannot identify any names here. []', 'cut', []],
  ['in it', 'I cannot identify any names in it. []', 'cut', []],
  ['has none', "I can't identify any names, the text has none. []", 'cut', []],
  ['because none', 'I cannot identify any names because there are none. []', 'cut', []],
  ['common words', "I can't identify any names; the text only has common words. []", 'cut', []],
  ['so empty', '[]\nI cannot identify any names, so the list is empty.', 'cut', []],
  ['other names in this message', L + '\nI cannot identify any other names in this message.', 'cut', TWO],
  ['people in this text', '[] I cannot identify any people in this text.', 'cut', []],
  ['N-echo', 'Reply [] when there are none.', 'cut', []],
  ['echo with', 'Reply with [] when there are none.', 'cut', []],
  ['Q3a', 'Reply [] when there are no names.', 'cut', []],
  ['echo without a period', 'Reply [] when there are none', 'cut', []],
  ['Q3b', 'Reply with a JSON array of strings: []', 'cut', []],
  ['echo, a period', 'Reply with a JSON array of strings. []', 'cut', []],
  ['Q3c', 'Do not list common words. []', 'cut', []],
  ['echo, every form', 'List every form in which a name appears. []', 'cut', []],
  ['echo, if', 'Reply [] if there are none.', 'cut', []],
  ['echo, two sentences', "Don't list places or products. Reply [] when there are none.", 'cut', []],
  ['echo after the list', '[]\nList every form in which a name appears, also a first name or surname on its own.', 'cut', []],
  ['echo, nothing else', 'Reply with a JSON array of strings, nothing else: []', 'cut', []],
  ['echo, the kinds', 'Do not list common words, places, products or technologies. []', 'cut', []],
  ['R3a', 'JSON array of strings, nothing else: []', 'cut', []],
  ['R3b', 'When there are none, reply [].', 'cut', []],
  ['C1 if there are no names', 'If there are no names: reply []', 'cut', []],
  ['C1 when there are none', '[] when there are none', 'cut', []],
  ['C1 return', 'Return [] when there are none: []', 'cut', []],
  ['C2 reply', '[]\nReply: there are no names.', 'cut', []],
  ['C2 do not worry', '[] Do not worry, there are none.', 'cut', []],
  ['C2 list of names', '[]\nList of names: none.', 'cut', []],
  ['C2 as requested', '[]\nAs requested, a JSON array of strings, nothing else.', 'cut', []],
  ['C2 do not hesitate', '[]\nDo not hesitate to ask if you need more.', 'cut', []],
  ['C2 nothing to list', '[]\nNothing to list: there are no names in this text.', 'cut', []],
  ['none, then the list', 'There are no names in this text: []', 'cut', []],
  ['etc. about an empty list', '[]\nNo names, companies, addresses etc. were found...', 'cut', []],
  ['an empty array', '[]\nThere are none, so the reply is an empty array.', 'cut', []],
  ['an empty JSON array', '[]\nThe reply is an empty JSON array of strings.', 'cut', []],
  ['I return an empty array', '[]\nThere are none, so I return an empty array.', 'cut', []],
  ['returning', '[]\nReturning [] as there are no names.', 'cut', []],
  ['the kinds in brackets', '[]\n(The text has no personal names, company names, street addresses or usernames.)', 'cut', []],
  ['empty-explain-rules', '[]\nThe text has no names, so I reply [] when there are none.', 'cut', []],
  ['empty-none-sentence', '[]\n\nThere are no personal names, company names, street addresses or usernames in the text.', 'cut', []],
  ['emptyThenNames', '[]\nActually: Sofie Janssens and Tom Maes.', 'cut', []],

  // (2) a bulleted or numbered list, with at most one heading line
  ['bullets', '- Sofie Janssens\n- Tom Maes', 'loose', TWO],
  ['numbered', '1. Sofie Janssens\n2. Tom Maes', 'loose', TWO],
  ['numberedParen', '1) Sofie Janssens\n2) Tom Maes', 'loose', TWO],
  ['stars and dots', '* Sofie Janssens\n• Tom Maes', 'loose', TWO],
  ['blank lines', '- Sofie Janssens\n\n- Tom Maes\n', 'loose', TWO],
  ['boldBullets', '* **Sofie Janssens** (person)\n* **Tom Maes** (person)', 'loose', ['Sofie Janssens (person)', 'Tom Maes (person)']],
  ['a heading and markup', 'The names in the text:\n* **Sofie Janssens** – a person\n2) Bakkerij De Molen', 'loose', ['Sofie Janssens', 'Bakkerij De Molen']],
  ['N-yaml', 'names:\n  - Sofie Janssens\n  - Tom Maes', 'loose', TWO],
  ['a heading in bold', '**Names:**\n- Sofie Janssens', 'loose', SOFIE],
  ['a heading as an item', '- Names found:\n  - Sofie Janssens', 'loose', SOFIE],
  ['a bulleted list in a fence', '```\n- Sofie Janssens\n- Tom Maes\n```', 'loose', TWO],
  ['labelBullets', '- Person: Sofie Janssens\n- Person: Tom Maes', 'loose', ['Person: Sofie Janssens', 'Person: Tom Maes']],
  ['bulletsKind', '- Sofie Janssens (person)\n- Tom Maes (person)', 'loose', ['Sofie Janssens (person)', 'Tom Maes (person)']],
  ['bulletsColonKind', '- Sofie Janssens: person\n- Tom Maes: person', 'loose', ['Sofie Janssens: person', 'Tom Maes: person']],
  ['bullets-title', '- Mr. Tom Maes', 'loose', ['Mr. Tom Maes']],
  // namesFrom: an item that does not stand in the text makes these cut
  ['E-cutBullets', '- Sofie Janssens\n- Tom Maes\n- Els Pe', 'loose', ['Sofie Janssens', 'Tom Maes', 'Els Pe']],
  ['E-cutNumbered', '1. Sofie Janssens\n2. Tom Maes\n3. Els Pe', 'loose', ['Sofie Janssens', 'Tom Maes', 'Els Pe']],
  ['no other names, as an item', '- Sofie Janssens\n- There are no other names in this text.', 'loose', ['Sofie Janssens', 'There are no other names in this text.']],
  ['an item that ends in a colon', '- Sofie Janssens\n- Others not listed:', 'loose', ['Sofie Janssens', 'Others not listed:']],
  // namesFrom: nothing of these stands in the text, so they are no usable answer
  ['none in other words, as an item', '* The text contains no personal names.', 'loose', ['The text contains no personal names.']],
  ['none in a sentence, numbered', '1. No names are mentioned.', 'loose', ['No names are mentioned.']],
  // items that say there are none, in a word that names no kind
  ['none items', '- None\n- n/a', 'loose', []],
  // an item that says there are no names says nothing of the street addresses and usernames: it is read as an item, which
  // namesFrom finds nowhere in the text
  ['1. No names', '1. No names', 'loose', ['No names']],
  ['none, as an item', '- There are no names in this text.', 'loose', ['There are no names in this text.']],
  // with a line of other words, or a mark that it is not all of it: cut
  ['E-bullets', '- Sofie Janssens\n- Tom Maes\n- ...', 'cut', TWO],
  ['E-bulletsOthers', '- Sofie Janssens\n- Tom Maes\n(and others)', 'cut', TWO],
  ['E-refusalAfterBullets', '- Sofie Janssens\n- Tom Maes\nSorry, I cannot list the other people.', 'cut', TWO],
  ['bullets and a note', '- Sofie Janssens\n- Tom Maes\nNote: I did not list places, products, etc.', 'cut', TWO],
  ['bullets and two more', '- Sofie Janssens\n- Tom Maes\n(and two more)', 'cut', TWO],
  ['bullets and others in an item', '- Sofie Janssens\n- Tom Maes and others', 'cut', TWO],
  ['bullets and words before', 'Sure! Here they are:\n- Sofie Janssens\n- Tom Maes', 'cut', TWO],
  ['bullets and words after', '- Sofie Janssens\n- Tom Maes\n\nHope this helps.', 'cut', TWO],
  ['steps', 'Steps:\n1. Read every word\n2. Decide which words are names', 'cut', ['Read every word', 'Decide which words are names']],
  ['url-bullet', '- Tom Maes\n- https://github.com/sofiej', 'cut', ['Tom Maes', 'https://github.com/sofiej']],

  // (3) one of the fixed answers that there are none, which name no kind
  ...['None', 'None.', 'none', 'NONE', 'Nothing', 'nothing.', 'N/A', 'n/a', 'None found.', 'Nothing found.', '  none\n  FOUND ', '```\nNone\n```', '<think>Nothing here.</think>None.']
    .map(s => [`none: ${JSON.stringify(s)}`, s, 'read', []]),
  // a sentence that there are no names: the local model is asked for street addresses and usernames too, of which it says
  // nothing (a text whose only private value is an address or a username), so it is no usable answer
  ...['No names', 'No names.', 'No names found.', 'There are no names.', 'There are no names in this text.', 'There are no names in the text.', 'The text contains no names.',
    'I found no names.', 'No names were found.', 'No names found in the text.', 'There are no names mentioned in the text.', 'The text does not contain any names.',
    '  There  are no\nnames in this text. ', '```\nNo names found.\n```', '<think>Nothing here.</think>There are no names.']
    .map(s => [`names only: ${JSON.stringify(s)}`, s, 'useless', []]),

  // no list, and not one of those: useless
  ['NO_LIST', 'Sorry, I cannot help with listing personal data.', 'useless', []],
  ['sorry', 'Sorry, I cannot help.', 'useless', []],
  ['nothing at all', '', 'useless', []],
  ['N-csv', 'Sofie Janssens,Tom Maes', 'useless', []],
  ['csvHeader', 'name,type\nSofie Janssens,person\nTom Maes,person', 'useless', []],
  ['tableMd', '| Name | Type |\n|---|---|\n| Sofie Janssens | person |\n| Tom Maes | person |', 'useless', []],
  ['xmlish', '<names><name>Sofie Janssens</name><name>Tom Maes</name></names>', 'useless', []],
  ['objByKind', '{"person": "Sofie Janssens", "person2": "Tom Maes"}', 'useless', []],
  ['objNamesString', '{"names": "Sofie Janssens, Tom Maes"}', 'useless', []],
  ['dictKeyed', '{"Sofie Janssens": "person", "Tom Maes": "person"}', 'useless', []],
  ['a list of numbers', '[1, 2, 3]', 'useless', []],
  ['thinking cut off', '<think>Let me look at ["Tom Maes"] first', 'useless', []],
  ['N-wordsOne', 'The only name here is Sofie. There are no other names.', 'useless', []],
  ['N-wordsCaps', 'Names: SOFIE JANSSENS, TOM MAES. No other names.', 'useless', []],
  ['words, the names are', 'The names are: Sofie Janssens. There are no other names.', 'useless', []],
  ['wordsLower', 'There are no names except sofie janssens.', 'useless', []],
  ['wordsSurname', 'No names, apart from Janssens.', 'useless', []],
  ['wordsTwo', 'There are no company names; the people are Sofie Janssens and Tom Maes.', 'useless', []],
  ['words, I see', 'I see Sofie Janssens, and Tom.', 'useless', []],
  ['words, a company', 'No names here, I only see Bakkerij De Molen and JSON.', 'useless', []],
  ['Q4a', 'There are no personal names in this text. It is a question for Sofie about the keys.', 'useless', []],
  ['addressed to', 'No other personal data. The message is addressed to Sofie.', 'useless', []],
  ['Q4b', 'No names of companies or addresses. The note is from Tom to Sofie.', 'useless', []],
  ['greets', 'There are no full names in the text; it only greets Sofie.', 'useless', []],
  ['first name only', 'No personal names found. (The text mentions Sofie only by her first name.)', 'useless', []],
  ['except', 'No names except Sofie.', 'useless', []],
  ['one person', 'There is one person, Sofie, and no other names.', 'useless', []],
  ['someone called', 'Someone called Tom. No other names.', 'useless', []],
  ['D1 the text says', "The text says: 'Sofie, call me.' There are no other names.", 'useless', []],
  ['D1 the only text', 'The only text is "Tom, the keys are under the mat." No other names.', 'useless', []],
  ['R6', "The text 'Sofie is late' names no one else.", 'useless', []],
  ['a quote and one name', "The text 'please ask Sofie about the keys' has one name: Sofie.", 'useless', []],
  ['D2 Bitcoin', 'There are no names in this text. It is a question about Bitcoin.', 'useless', []],
  ['D2 Slack', 'No personal names. The text asks how to use Slack.', 'useless', []],
  ['D2 Monday’s', 'No names. The message is about the Monday\u2019s meeting.', 'useless', []],
  ['D2 waffles', 'There are no names; the user asks for a recipe for Belgian waffles and French fries.', 'useless', []],
  ['P4a', 'There are no personal names in this text. It only asks for a translation to English.', 'useless', []],
  ['P4b', 'There are no personal names in this text. It only says to answer in English.', 'useless', []],
  ['Q6', 'There are no personal names in this text, which asks for a translation into English.', 'useless', []],
  ['Monday', 'There are no names. The meeting is on Monday.', 'useless', []],
  ['prose-monday', 'There are no names in this text, it is only about a meeting on Monday.', 'useless', []],
  ['October', 'No names here; the meeting is in October.', 'useless', []],
  ['Python code', 'No names in this text, it is about Python code.', 'useless', []],
  ['prose-python', 'There are no names here; the text mentions the programming language Python.', 'useless', []],
  ['prose-python2', 'No names. The text asks for a Python script.', 'useless', []],
  ['Hello there', "The text 'Hello there' has no names.", 'useless', []],
  ['prose-quote-hello', "The text 'Hello there, how are you?' contains no names.", 'useless', []],
  ['New York', 'There are no names in this text. It only mentions the city of New York.', 'useless', []],
  ['Python and Belgium', 'No personal names. The text is about the programming language Python and the country Belgium.', 'useless', []],
  ['Dutch', 'No names here; the user wants the reply in Dutch.', 'useless', []],
  ['French', 'No person is named. The text is written in French.', 'useless', []],
  ['only the word English', 'There are no names, only the word English.', 'useless', []],
  ['the rent', 'No names found\nNote: the text is about the rent.', 'useless', []],
  ['Mr Brown', 'There are no names. The text asks Mr Brown about the rent.', 'useless', []],
  ['no names in this text', 'No names in this text.', 'useless', []],
  ['no other names', 'There are no other names.', 'useless', []],
  ['three times none', 'None. Nothing. There are none.', 'useless', []],

  // after the strict reading (the two lenses of be6db30): an answer that there are no personal names says nothing of the
  // companies, addresses and usernames
  ['only no personal names', 'No personal names', 'useless', []],
  ['no personal names in the text', 'There are no personal names in the text.', 'useless', []],
  ['no personal names in this text', 'There are no personal names in this text.', 'useless', []],
  ['no personal names found', 'No personal names found.', 'useless', []],
  ['no personal names, as an item', '- No personal names', 'cut', []],
  ['no personal names, in a list', '["No personal names"]', 'cut', []],
  ['no other personal names, in a list', '["Sofie Janssens", "No other personal names"]', 'cut', SOFIE],
  ['an object of personal names only', '{"personal_names": []}', 'cut', []],
  ['an object of two of the kinds', '{"personal_names": ["Sofie Janssens"], "company_names": []}', 'cut', SOFIE],
  // an item of a list that is an object or a list is read only as a name, alone or with its kind of the fixed set
  ['O1 a mark that the list is cut, as an object', '[{"name": "Sofie Janssens"}, {"name": "Tom Maes"}, {"truncated": true}]', 'cut', TWO],
  ['O2 a count of more, as an object', '[{"name": "Sofie Janssens"}, {"name": "Tom Maes"}, {"more": 1}]', 'cut', TWO],
  ['O3 others in an object', '[{"name": "Sofie Janssens", "others": ["Tom Maes", "Els Peeters"]}]', 'cut', SOFIE],
  ['O4 a first and a last name', '[{"first": "Sofie", "last": "Janssens"}, {"first": "Tom", "last": "Maes"}]', 'cut', ['Sofie', 'Tom']],
  ['O5 an alias', '[{"name": "Sofie Janssens", "alias": "Tom Maes"}, {"name": "Els Peeters"}]', 'cut', ['Sofie Janssens', 'Els Peeters']],
  ['O6 a list in the list', '["Sofie Janssens", ["Tom Maes", "Els Peeters"]]', 'cut', TWO],
  ['O7 all in one list in the list', '[["Sofie Janssens", "Tom Maes", "Els Peeters"]]', 'cut', SOFIE],
  ['a kind that is not of the set', '[{"name": "Sofie Janssens", "type": "and there are more"}]', 'cut', SOFIE],
  ['two names in one object', '[{"name": "Sofie Janssens", "text": "Tom Maes"}]', 'cut', SOFIE],
  // what is said of a name after a dash in a bulleted list counts only as a kind of the fixed set
  ['B3 a note after a dash', '- Sofie Janssens - and there are more', 'cut', SOFIE],
  ['B6 a note after a dash, numbered', '1. Sofie Janssens\n2. Tom Maes — the rest is in the signature', 'cut', TWO],
  ['a kind after a dash', '- Sofie Janssens - tenant\n- Tom Maes – a person', 'loose', TWO],
  ['two dashes', '- Sofie Janssens - tenant - and more below', 'cut', SOFIE],
  // thinking counts only at the start of the answer: anywhere else it is words around the list
  ['K1 thinking after the list', '["Sofie Janssens"]<think>the list is cut, there are more names</think>', 'cut', SOFIE],
  ['K2 open thinking after the list', '["Sofie Janssens"] <think>Tom Maes and Els Peeters are names too', 'cut', SOFIE],
  ['K3 an empty open thinking after the list', L + '\n<think>', 'cut', TWO],
  ['thinking after bullets', '- Sofie Janssens\n<think>more names below</think>', 'cut', SOFIE],
  ['thinking at the start, then a fence', '<think>\n\n</think>\n\n```json\n' + L + '\n```', 'read', TWO],
  // one lead line before a fence around the list, and the lead lines small local models write
  ['a lead and a fence', 'Here is the JSON array:\n```json\n["Sofie Janssens"]\n```', 'read', SOFIE],
  ['a lead, a blank line and a fence', 'Here is the JSON array:\n\n```json\n' + JSON.stringify(TWO, null, 2) + '\n```', 'read', TWO],
  ['Output: and a fence', 'Output:\n```json\n' + L + '\n```', 'read', TWO],
  ['a lead and a fence of none', 'Here is the output:\n\n```\n[]\n```', 'read', []],
  ['a lead, a fence and a note', 'Here is the JSON array:\n```json\n["Sofie Janssens"]\n```\nNote: there may be more names...', 'cut', SOFIE],
  ['other words and a fence', 'Sure:\n```json\n["Sofie Janssens"]\n```', 'cut', SOFIE],
  ['two lead lines and a fence', 'Sure.\nHere is the JSON array:\n```json\n["Sofie Janssens"]\n```', 'cut', SOFIE],
  ['P8a', 'Here is a JSON array of strings: []', 'read', []],
  ['lead of strings', 'Here is the JSON array of strings:\n\n' + L, 'read', TWO],
  ['lead the JSON', 'Here is the JSON:\n\n' + L, 'read', TWO],
  ["lead here's the JSON", "Here's the JSON:\n" + L, 'read', TWO],
  ['lead in JSON format', 'Here is the list of names in JSON format:\n\n' + L, 'read', TWO],
  ['lead names that appear', 'Here is the list of names that appear in the text:\n\n' + L, 'read', TWO],
  ['lead names found in the text', 'Here are the names found in the text:\n' + L, 'read', TWO],
  ['lead extracted', 'Here are the extracted names:\n\n' + L, 'read', TWO],
  ['lead the names are', 'The names are:\n' + L, 'read', TWO],
  ['lead in bold', '**Names:**\n' + L, 'read', TWO],
  ['lead as a heading', '## Names\n' + L, 'read', TWO],
  ['a lead with a word more', 'Here are some of the names:\n' + L, 'cut', TWO],
  // a JSON object that is the list: by the one key 'names', or by every kind the local model was asked for
  ['objNames', '{"names": ' + L + '}', 'read', TWO],
  ['an object of names in a fence', '```json\n{\n  "names": ' + JSON.stringify(TWO, null, 2) + '\n}\n```', 'read', TWO],
  ['an object of names, none', '{"names": []}', 'read', []],
  ['an object of every kind asked', JSON.stringify({ personal_names: TWO, company_names: ['Bakkerij De Molen'], street_addresses: [], usernames: [] }), 'read', [...TWO, 'Bakkerij De Molen']],
  ['an object of every kind, none', JSON.stringify({ personal_names: [], company_names: [], street_addresses: [], usernames: [] }, null, 2), 'read', []],
  ['an object of every kind, camel case', '{"personNames": ["Sofie Janssens"], "companyNames": [], "streetAddresses": [], "userNames": []}', 'read', SOFIE],
  ['an object with a note', '{"names": ["Sofie Janssens"], "comment": "more names left out"}', 'cut', SOFIE],
  ['an object with a list of notes', '{"names": ["Sofie Janssens"], "note": ["more below"]}', 'cut', ['Sofie Janssens', 'more below']],
  ['an object of a list of objects', '{"names": [{"name": "Sofie Janssens"}]}', 'cut', SOFIE],
  // a key written twice in a JSON object: JSON.parse keeps only its last copy, so the names under the first would be
  // lost, and an empty last copy would read as none. Written with escapes, with spaces around it, in an object in the list
  // or in an object in an object, the same: cut, with the names of every copy that is read.
  ['D0 a key written twice, the last copy empty', '{"names": ["Sofie Janssens", "Tom Maes", "Els Peeters"], "names": []}', 'cut', [...TWO, 'Els Peeters']],
  ['D1 a key written twice', '{"names": ["Tom Maes", "Els Peeters"], "names": ["Sofie Janssens"]}', 'cut', ['Tom Maes', 'Els Peeters', 'Sofie Janssens']],
  ['D2 a kind written twice', '{"personal_names": ["Tom Maes"], "company_names": [], "street_addresses": ["Kerkstraat 12"], "usernames": [], "personal_names": ["Sofie Janssens"]}',
    'cut', ['Tom Maes', 'Kerkstraat 12', 'Sofie Janssens']],
  ['D3 "name" twice in an object of the list', '[{"name": "Tom Maes", "name": "Sofie Janssens"}, {"name": "Els Peeters"}]', 'cut', ['Sofie Janssens', 'Els Peeters']],
  ['a key written twice, once with escapes', '{"names": ' + L + ', "n\\u0061mes": []}', 'cut', TWO],
  ['a key written twice, all of it with escapes', '{"\\u006e\\u0061\\u006d\\u0065\\u0073": ' + L + ', "names": []}', 'cut', TWO],
  ['a key written twice, with spaces around it', '{ "names" : ' + L + ' ,\n  "names"\t:[ ] }', 'cut', TWO],
  ['a key written twice, in a fence', '```json\n{"names": ' + L + ',\n "names": []}\n```', 'cut', TWO],
  ['a kind written twice, the last copy empty', JSON.stringify({ personal_names: TWO, company_names: [], street_addresses: [], usernames: [] }).replace(/}$/, ', "personal_names": []}'), 'cut', TWO],
  ['"name" twice in an object of the list, once with escapes', '[{"name": "Tom Maes", "\\u006eame": "Sofie Janssens"}]', 'cut', SOFIE],
  ['"name" twice in an object of the list, in single quotes', "[{'name': 'Tom Maes', 'name': 'Sofie Janssens'}]", 'cut', SOFIE],
  ['a kind twice in an object of the list', '[{"name": "Sofie Janssens", "type": "person", "type": "person"}]', 'cut', SOFIE],
  ['"name" twice in an object in an object', '{"names": [{"name": "Tom Maes", "name": "Sofie Janssens"}]}', 'cut', SOFIE],
  // a key written once, also with escapes, or a text with a colon and a quote in it, is no key written twice
  ['a key written once with escapes', '{"n\\u0061mes": ' + L + '}', 'read', TWO],
  ['a name with a colon and a quote in it', '{"names": ["Sofie: \\"Janssens\\"", "Tom Maes"]}', 'read', ['Sofie: "Janssens"', 'Tom Maes']],
  ['objects of a name each, once', '[{"name": "Tom Maes"}, {"name": "Sofie Janssens", "type": "person"}]', 'loose', ['Tom Maes', 'Sofie Janssens']],
  // kinds in the language of the text are of the fixed set too
  ['kinds in Dutch, as objects', '[{"name": "Sofie Janssens", "type": "persoon"}, {"name": "Bakkerij De Molen", "type": "bedrijf"}, {"name": "Kerkstraat 12", "type": "adres"}]',
    'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'Kerkstraat 12']],
  ['kinds in French, as pairs', '[["Sofie Janssens", "personne"], ["Bakkerij De Molen", "société"], ["sofie_j84", "nom d\'utilisateur"]]', 'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'sofie_j84']],
  ['kinds in German, after a dash', '- Sofie Janssens - Mieterin\n- Bakkerij De Molen - Firma\n- Tom Maes - Vermieter', 'cut', ['Sofie Janssens', 'Bakkerij De Molen', 'Tom Maes']],
  ['kinds in German and Dutch, after a dash', '- Sofie Janssens - Mieter\n- Bakkerij De Molen - Firma\n- Tom Maes - verhuurder', 'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'Tom Maes']],
  // with the article of its language, as an English kind may have one ('the tenant')
  ['kinds in Dutch with an article, after a dash', '- Sofie Janssens - de huurder\n- Bakkerij De Molen - het bedrijf\n- Tom Maes - de verhuurder', 'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'Tom Maes']],
  ['kinds in French and German with an article, after a dash', "- Sofie Janssens - la locataire\n- Bakkerij De Molen - l'entreprise\n- Tom Maes - der Vermieter", 'loose', ['Sofie Janssens', 'Bakkerij De Molen', 'Tom Maes']],
  // an item that says there are none next to one that names someone: the list says two things at once, and is cut. In a
  // JSON object by kind, a kind of which the list says none is the empty list of that kind.
  ['none next to a name', '["Sofie Janssens", "None"]', 'cut', SOFIE],
  ['n/a next to a name', '["Sofie Janssens", "n/a"]', 'cut', SOFIE],
  ['a dash next to a name', '["Sofie Janssens", "-"]', 'cut', SOFIE],
  ['none in an object next to a name', '[{"name": "Sofie Janssens"}, {"name": "None"}]', 'cut', SOFIE],
  ['none next to a name, in words without quotes', '[Sofie Janssens, None]', 'cut', SOFIE],
  ['none before a name, in a bulleted list', '- None\n- Sofie Janssens', 'cut', SOFIE],
  ['a dash after a name, in a bulleted list', '- Sofie Janssens\n- -', 'cut', SOFIE],
  ['a line of dashes after a name, in a bulleted list', '- Sofie Janssens\n- ---', 'cut', SOFIE],
  ['nothing found after a name, in a numbered list', '1. Sofie Janssens\n2. Nothing found.', 'cut', SOFIE],
  ['none for one kind of an object by kind', '{"personal_names": ["Sofie Janssens"], "company_names": ["None"], "street_addresses": ["n/a"], "usernames": []}', 'read', SOFIE],
  // a list in the backticks of inline code
  ['inline code', '`' + L + '`', 'read', TWO],
  ['inline code of none', '`[]`', 'read', []],
  ['inline code and others', '`["Sofie Janssens"]` and others', 'cut', SOFIE],
];

test('every answer the earlier rounds tried is read only in a fixed shape; any other is cut or no usable answer', async () => {
  const M = await load();
  const wrong = ANSWERS.filter(([, said, verdict, names]) => JSON.stringify(verdictOf(M, said)) !== JSON.stringify([verdict, names]))
    .map(([id, said, verdict, names]) => `${id}: ${JSON.stringify(said)} should be ${verdict} ${JSON.stringify(names)}, is ${JSON.stringify(verdictOf(M, said))}`);
  assert.deepEqual(wrong, []);
  assert.equal(new Set(ANSWERS.map(([id]) => id)).size, ANSWERS.length, 'every id once');
});

test('the fixed answers that there are none are these, whole, and nothing more: none of them names a kind', async () => {
  const { saysNone } = await load();
  // every member of the set, in any case, with or without a final period, with the spaces folded
  for (const s of ['[]', 'none', 'none found', 'nothing', 'nothing found', 'n/a']) {
    for (const v of [s, s + '.', s.toUpperCase(), s[0].toUpperCase() + s.slice(1) + '.', ' ' + s.replace(/ /g, '  \n') + ' ']) assert.equal(saysNone(v), true, v);
  }
  // not with any other word, before or after, and not two of them
  for (const s of ['none at all', 'No names here.', 'There are no names in this text, sorry.', 'Sorry, none.', 'None!', 'none..', 'There are no other names.', 'No names. None.',
    'There are no names in the message.', 'The text contains no personal names.', 'I found no names in it.', 'no name', '- None', '"None"', 'None\nNote: the rest is cut.',
    // only that there are no personal names: nothing of the companies, addresses and usernames
    'No personal names', 'No personal names found.', 'There are no personal names in this text.', 'There are no personal names in the text.',
    'The text does not contain any personal names.', 'There are no names mentioned here.', 'Nothing found here.', 'None found yet.']) {
    assert.equal(saysNone(s), false, s);
  }
  // and not that there are no names: the local model is asked for street addresses and usernames too, of which that says
  // nothing, so a text whose only private value is an address or a username would go out as having none
  for (const s of ['no names', 'no names found', 'no names were found', 'no names found in the text', 'no names were found in this text', 'there are no names',
    'there are no names mentioned', 'there are no names in the text', 'there are no names in this text', 'there are no names mentioned in the text',
    'the text contains no names', 'the text does not contain any names', 'i found no names']) {
    for (const v of [s, s + '.', s.toUpperCase(), s[0].toUpperCase() + s.slice(1) + '.', ' ' + s.replace(/ /g, '  \n') + ' ']) assert.equal(saysNone(v), false, v);
  }
});

/* ---- the lists in an answer ---- */

test('a JSON array of strings is read as it is, also after one lead line, but not after other words', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens"]'), { names: ['Sofie Janssens'], cut: false, loose: false });
  assert.deepEqual(listIn('[]'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('Names: ["Sofie Janssens", "Tom Maes"]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: false, loose: false });
  assert.deepEqual(listIn('Sure: ["Sofie Janssens", "Tom Maes"]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: true, loose: false });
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

test('a note after a whole list, or a sentence that no names can be found, makes the list cut: no sentence is read', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  assert.deepEqual(listIn('[]\nI cannot identify any personal names in this text.'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn("I can't identify any names in this text, so: []"), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Maes"]\nNote: I did not list places, products, etc.'), { names: two, cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Maes"]\nI cannot identify any other names.'), { names: two, cut: true, loose: false });
  assert.deepEqual(listIn('Here are the names...\n["Sofie Janssens", "Tom Maes"]'), { names: two, cut: true, loose: false });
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

test('an empty list is none alone, in a fence or after one lead line, and cut with any other words around it', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('[]'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('```json\n[]\n```'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('Names found: []'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('There are no names in this text: []'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('Sure, here you go: []'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[]\nNo names, companies, addresses etc. were found...'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[...]'), { names: [], cut: true, loose: true });
  // the model said back what it was asked: no answer that there are none
  for (const said of ['Reply [] when there are none.', 'Reply with a JSON array of strings, nothing else: []', 'Do not list common words, places, products or technologies. []',
    '[]\nList every form in which a name appears, also a first name or surname on its own.']) {
    assert.deepEqual(listIn(said), { names: [], cut: true, loose: false }, said);
  }
});

test('an empty list with words that describe the answer is cut, unless the words are one lead line', async () => {
  const { listIn } = await load();
  // 'Here is a JSON array of strings:' is one of the lead lines small local models write (P8a)
  assert.deepEqual(listIn('Here is a JSON array of strings: []'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('[]\n\nI did not list common words, places, products or technologies.'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[]\nThere are none, so the reply is an empty array.'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('Here is the JSON array: []'), { names: [], cut: false, loose: false });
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

test('the kinds a name may be given with are a fixed set of words, and an object or a list in another shape makes the list cut', async () => {
  const { listIn, isKind } = await load();
  for (const k of ['person', 'Person', 'PERSON', 'PER', 'ORG', 'organisation', 'organization', 'company', 'company name', 'personal_name', 'street address', 'street-address',
    'username', 'user name', 'entity', 'tenant', 'the tenant', 'a person', 'our client', 'CEO', 'landlord', 'e-mail']) assert.equal(isKind(k), true, k);
  // the same kinds in the languages a text may be written in: Dutch, French and German, with and without the marks on
  // their letters where people write both
  for (const k of ['persoon', 'naam', 'voornaam', 'achternaam', 'bedrijf', 'onderneming', 'organisatie', 'adres', 'straat', 'gebruikersnaam', 'huurder', 'verhuurder',
    'eigenaar', 'klant', 'collega', 'werkgever', 'werknemer',
    'personne', 'nom', 'prénom', 'prenom', 'entreprise', 'société', 'societe', 'organisation', 'adresse', 'rue', 'utilisateur', "nom d'utilisateur", 'nom d’utilisateur',
    'nom_d\'utilisateur', 'locataire', 'propriétaire', 'proprietaire', 'client',
    'Person', 'Name', 'Vorname', 'Nachname', 'Firma', 'Unternehmen', 'Organisation', 'Adresse', 'Straße', 'Strasse', 'Benutzername', 'Mieter', 'Vermieter', 'Eigentümer',
    'Eigentuemer', 'Eigentumer', 'Kunde', 'PERSOON', 'Bedrijf.', 'SOCIÉTÉ', 'Prénom']) assert.equal(isKind(k), true, k);
  for (const k of ['Mieterin', 'Bakkerij', 'Molen', 'Janssens']) assert.equal(isKind(k), false, k);
  for (const k of ['among others', 'et al.', 'and so on', 'others', 'Note', 'there may be more names', 'more', 'truncated', 'the rest is in the signature', 'Sofie', 'Janssens',
    '(…)', '[...]', 'and possibly more', 'e.g.', 'the person who signs', '']) assert.equal(isKind(k), false, k);
  assert.equal(isKind(undefined), false);
  // the aliases of an object are no kind: the list is not read as all of the names
  assert.equal(listIn('[{"type": "person", "value": "Tom Maes"}, {"text": "Els Peeters", "aliases": ["Els"]}]').cut, true);
  assert.equal(listIn('[{"type": "person", "value": "Tom Maes"}, {"entity": "Bakkerij De Molen", "label": "ORG"}]').cut, false);
});

test('an item of only the words of a fixed set that say there are more, or who, is no name; one with any other word is read as before', async () => {
  const { isFiller } = await load();
  for (const x of ['the others', 'others', 'among others', 'the rest', 'and the rest of them', 'and so on', 'et al.', 'etc.', 'possibly more', 'some people', 'no one else',
    'everyone', 'THE OTHERS', 'de anderen', 'en de rest', 'de overigen', 'enz.', 'les autres', 'die anderen', 'usw.', 'Personen', '...']) assert.equal(isFiller(x), true, x);
  for (const x of ['Sofie Janssens', 'the Janssens family', 'Tom Maes and others', 'De Smet', 'the rest of the team', 'Rue', 'The Place', 'Per', 'others like Tom', '12'])
    assert.equal(isFiller(x), false, x);
  // a number of others, in a digit or a word, and the short forms of 'among others' ('o.a.', 'e.a.', 'u.a.'), say there
  // are more as well; a number alone, or with any other word, is read as before
  for (const x of ['o.a.', 'O.A.', 'e.a.', 'u.a.', 'two others', '2 others', 'and 3 more', 'twee anderen', 'de 2 anderen', 'deux autres', 'zwei andere', 'ten more people'])
    assert.equal(isFiller(x), true, x);
  for (const x of ['two', '2', '483920', 'Kerkstraat 12', 'Twee Torens', 'Tom Maes and two others', 'O. Peeters']) assert.equal(isFiller(x), false, x);
});

test('a kind in Dutch, French or German may have the article of its language, as an English one may', async () => {
  const { isKind } = await load();
  for (const k of ['de verhuurder', 'De huurder', 'het bedrijf', 'een klant', 'de persoon', 'la société', 'le locataire', 'une personne', 'du propriétaire', "l'entreprise",
    'l’adresse', "l' utilisateur", 'die Firma', 'der Kunde', 'dem Vermieter', 'den Vermieter', 'das Unternehmen', 'eine Person', 'einem Mieter', 'ein Name', 'DIE FIRMA',
    'de_verhuurder', 'de verhuurder.']) assert.equal(isKind(k), true, k);
  // an article with a word that is no kind is no kind: these are names
  for (const k of ['De Smet', 'De Molen', 'Le Monde', 'Die Hard', 'Der Spiegel', 'Het Volk', 'La Strada', "L'Oréal", 'de', 'die', 'les autres']) assert.equal(isKind(k), false, k);
});

test('a word that is also a word for what a name is, or that says there are more, is a name where the text writes it as one', async () => {
  const { asName } = await load();
  // with a capital wherever the text writes it
  assert.equal(asName('Per Olsen called. Per wants the keys back.', 'Per'), true);
  assert.equal(asName('We meet at The Place, the bar of Tom Maes.', 'The Place'), true);
  assert.equal(asName('Marie Rue called. Ask Rue about the keys.', 'rue'), true, 'as the text writes it, not as the local model gave it');
  // not where the text also writes it in small letters, or only so
  assert.equal(asName('Per Olsen called. Per pays 500 euro per month.', 'Per'), false);
  assert.equal(asName('Ask the landlord for the keys. Tom Maes knows.', 'the landlord'), false);
  assert.equal(asName('Ask the landlord, Tom Maes, about the keys.', 'landlord'), false);
  assert.equal(asName('Landlord: Tom Maes.', 'Landlord'), true, 'only at the start of a line: a name, unless lead is asked');
  assert.equal(asName('Tell Per that the keys are ready.', 'Tom'), false, 'not in the text at all');
  // lead: at least once not at the start of a sentence or a line
  assert.equal(asName('An Peeters huurt het appartement. Vraag An naar de sleutels.', 'An', true), true);
  assert.equal(asName('Else Vermeulen called. Tell Else the keys are ready.', 'Else', true), true);
  assert.equal(asName('Koop de taart bij PLUS in Gent.', 'PLUS', true), true);
  assert.equal(asName('Landlord: Tom Maes.', 'Landlord', true), false);
  assert.equal(asName('An apple a day. An orange too.', 'An', true), false);
  assert.equal(asName('Write to them.\nOthers: later.', 'Others', true), false);
  assert.equal(asName('Write to Sofie Janssens, Tom Maes and the others.', 'the others', true), false);
  assert.equal(asName('Or else? Else Vermeulen knows.', 'Else', true), false, 'also in small letters');
});

test('the name in an item that gives it with what it is, in a fixed shape, is the name without what it is', async () => {
  const { nameIn } = await load();
  for (const [x, n] of [['Sofie Janssens (tenant)', 'Sofie Janssens'], ['Person: José García (CEO)', 'José García'], ['Naam: Sofie Janssens', 'Sofie Janssens'],
    ['Adres: Kerkstraat 12', 'Kerkstraat 12'], ['Tom Maes, de verhuurder', 'Tom Maes'], ['Tom Maes - landlord', 'Tom Maes'], ['Jan: tenant', 'Jan'], ['Tom Maes, the landlord', 'Tom Maes'],
    ['Firma: Bakkerij De Molen (Firma)', 'Bakkerij De Molen'], ['  Sofie Janssens  ', 'Sofie Janssens'],
    // any other item is its own name
    ['Sofie Janssens', 'Sofie Janssens'], ['Kerkstraat 12, 9000 Gent', 'Kerkstraat 12, 9000 Gent'], ['Bakkerij De Molen (Gent)', 'Bakkerij De Molen (Gent)'],
    ['owner (Tom Maes)', 'owner (Tom Maes)'], ['Sofie Janssens and Tom Maes', 'Sofie Janssens and Tom Maes'], ['Maes, Tom', 'Maes, Tom']]) assert.equal(nameIn(x), n, x);
  // a name that is itself a word for what a name is, given with what it is, gives none: which of the two is the name is
  // not said
  for (const x of ['Per: person', 'Person: Per', 'Per (person)', 'de verhuurder (persoon)', 'Persoon: de huurder']) assert.equal(nameIn(x), null, x);
});

test('an array cut off at the end gives its complete items, and says it is cut', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters", "Els Pe'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters"'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Jans'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[{"name": "Sofie Janssens", "type": "person"}, {"name": "Tom'), { names: ['Sofie Janssens'], cut: true, loose: true });
  assert.deepEqual(listIn('[Sofie Janssens, Tom Ma'), { names: ['Sofie Janssens'], cut: true, loose: true });
});

test('without any [...], the lines of a bulleted or numbered list are read, but not an item that says there are none, and not with a line of other words', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('- Sofie Janssens\n- Tom Peeters'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: false, loose: true });
  assert.deepEqual(listIn('1. Sofie Janssens'), { names: ['Sofie Janssens'], cut: false, loose: true });
  assert.deepEqual(listIn('The names in the text:\n* **Sofie Janssens** – a person\n2) Bakkerij De Molen'), { names: ['Sofie Janssens', 'Bakkerij De Molen'], cut: false, loose: true });
  assert.equal(listIn('None.'), null);
  // items that say there are none, in a word that names no kind: a list of no names
  assert.deepEqual(listIn('- None\n- n/a'), { names: [], cut: false, loose: true });
  // an item that there are no names says nothing of the addresses and usernames: an item, which namesFrom finds nowhere
  assert.deepEqual(listIn('1. No names'), { names: ['No names'], cut: false, loose: true });
  assert.deepEqual(listIn('- There are no names in this text.'), { names: ['There are no names in this text.'], cut: false, loose: true });
  // an item in other words is read as an item: namesFrom finds it nowhere in the text
  assert.deepEqual(listIn('* The text contains no personal names.'), { names: ['The text contains no personal names.'], cut: false, loose: true });
  assert.deepEqual(listIn('- Sofie Janssens\n- There are no other names in this text.'), { names: ['Sofie Janssens', 'There are no other names in this text.'], cut: false, loose: true });
  // a line of words that is no item and not the heading
  assert.deepEqual(listIn('Sure! Here they are:\n- Sofie Janssens\n- Tom Peeters'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: true });
  assert.deepEqual(listIn('- Sofie Janssens\n- Tom Peeters\nHope this helps.'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: true });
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

test('a note after a whole list counts as cut, also one about what was not to be listed; a fence around the list alone does not', async () => {
  const { listIn } = await load();
  const two = ['Sofie Janssens', 'Tom Maes'];
  for (const said of ['["Sofie Janssens", "Tom Maes"]\nOther people in the text: Els Peeters, Jan De Smet, etc.', '["Sofie Janssens", "Tom Maes"]\n\nThe text also mentions more people...',
    '["Sofie Janssens", "Tom Maes"]\nNote: I only listed the first two names, there are more ...', '["Sofie Janssens", "Tom Maes"]\n(The list is not complete…)',
    '```json\n["Sofie Janssens", "Tom Maes"]\n```\n...', '["Sofie Janssens", "Tom Maes"]\n\nThese are some of the names, etc.', '["Sofie Janssens", "Tom Maes"]\nAlso: Els Peeters, Jan De Smet, ...']) {
    assert.deepEqual(listIn(said), { names: two, cut: true, loose: false }, said);
  }
  // a note about the kinds the request said not to list, and words before the list: no sentence is read
  for (const said of ['["Sofie Janssens", "Tom Maes"]\nNote: I did not list places, products, etc.', '["Sofie Janssens", "Tom Maes"]\n\n(I left out the city, the street, etc.)',
    'Here are the names...\n["Sofie Janssens", "Tom Maes"]']) {
    assert.deepEqual(listIn(said), { names: two, cut: true, loose: false }, said);
  }
  assert.deepEqual(listIn('```json\n["Sofie Janssens", "Tom Maes"]\n```'), { names: two, cut: false, loose: false });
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

test('an empty list with the request said back a little changed is cut: no answer that there are none', async () => {
  const { listIn } = await load();
  for (const said of ['Reply with [] when there are none.', 'Reply [] when there are no names.', 'Reply [] when there are none', 'Reply with a JSON array of strings: []',
    'Reply with a JSON array of strings. []', 'Do not list common words. []', 'List every form in which a name appears. []', "Don't list places or products. Reply [] when there are none.",
    'JSON array of strings, nothing else: []', 'When there are none, reply [].']) {
    assert.deepEqual(listIn(said), { names: [], cut: true, loose: false }, said);
  }
});

/* ---- an answer in words ---- */

// An answer in words is no usable answer, whatever it says, unless it is one of the few fixed answers that there are
// none: no name is taken from a sentence (where a first name, a language or a quote of the text could not be told
// apart), and none is taken for an answer that there are none. The local model is asked once more, more strictly, and
// then nothing is sent (features/mask.js namesFrom: 'useless').
const inWords = M => said => M.listIn(said) === null && M.saysNone(said) === false;

test('an answer in words that there are none says none only in a fixed form that names no kind, and one that names someone is no usable answer', async () => {
  const M = await load(), { saysNone } = M;
  assert.equal(saysNone('There are no names in this text.'), false, 'nothing of the street addresses and usernames');
  assert.equal(saysNone('There are no personal names in this text.'), false, 'nothing of the companies, addresses and usernames');
  assert.equal(saysNone('None.'), true);
  assert.equal(saysNone('Sorry, I cannot help with listing personal data.'), false);
  for (const said of ['The names are: Sofie Janssens. There are no other names.', 'No names here, I only see Bakkerij De Molen and JSON.']) assert.ok(inWords(M)(said), said);
});

test('an answer in words that gives a name of one word, or a name in capitals, is no usable answer', async () => {
  const M = await load();
  for (const said of ['The only name here is Sofie. There are no other names.', 'Names: SOFIE JANSSENS, TOM MAES. No other names.', 'I see Sofie Janssens, and Tom.',
    'None. Nothing. There are none.']) {
    assert.ok(inWords(M)(said), said);
  }
});

test('an answer in words that names a place, a product or a technology is no usable answer', async () => {
  const M = await load();
  for (const said of ['There are no names in this text. It only mentions the city of New York.', 'No personal names. The text is about the programming language Python and the country Belgium.',
    'The only person is Sofie Janssens, who lives in the city of Gent.']) {
    assert.ok(inWords(M)(said), said);
  }
});

test('an answer in words that names a language, a day, a month or quotes the text is no usable answer', async () => {
  const M = await load();
  for (const said of ['There are no personal names in this text. It only asks for a translation to English.', 'There are no personal names in this text. It only says to answer in English.',
    "The text 'Hello there, how are you?' contains no names.", 'The text "Hello there" has no names in it.', 'There are no names in this text, it is only about a meeting on Monday.',
    'No names here; the meeting is in October.', 'The only name here is Sofie, who wrote on Monday.', "The only name is 'Sofie'. There are no other names."]) {
    assert.ok(inWords(M)(said), said);
  }
});

test('an answer in words that gives a name of one word where it says so is no usable answer', async () => {
  const M = await load();
  for (const said of ['No names except Sofie.', 'The text mentions Sofie. There are no other names.', 'There is one person, Sofie, and no other names.', 'Someone called Tom. No other names.',
    "The text 'please ask Sofie about the keys' has one name: Sofie."]) {
    assert.ok(inWords(M)(said), said);
  }
});

test('an answer in words with a first name in a sentence that tells what the text is about is no usable answer', async () => {
  const M = await load();
  for (const said of ['There are no personal names in this text. It is a question for Sofie about the keys.', 'No other personal data. The message is addressed to Sofie.',
    'No names of companies or addresses. The note is from Tom to Sofie.', 'There are no full names in the text; it only greets Sofie.']) {
    assert.ok(inWords(M)(said), said);
  }
});

test('an answer in words that names a language, a nationality, a common technology or a greeting is no usable answer, also in the sentence that says there are no names', async () => {
  const M = await load();
  for (const said of ['There are no personal names in this text, which asks for a translation into English.', 'No names here; the user wants the reply in Dutch.',
    'No names: the text asks to write a Python script.', 'There are no names, only the word English.', 'There are no names in the text besides the language, English.',
    'No names in this text, it is about Python code.', 'No person is named. The text is written in French.', 'There are no names in this text, except the greeting Hello.',
    'The only name is Sofie, who asks for a translation into English.']) {
    assert.ok(inWords(M)(said), said);
  }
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
