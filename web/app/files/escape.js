// Text in and out of the files made from a reply: escaped for the XML of Word and Excel files, and read back from what
// the Markdown reader hands over, where a model's &nbsp;, &mdash; or &euro; is still written as an entity.
export const xesc = t => String(t).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The named entities of HTML 4 and a few later ones that models write, with the characters a browser shows for them.
// Each string names the characters from the code point before it on, one after the other; '-' skips one.
const RUNS = [
  [160, 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest'
    + ' Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig'
    + ' agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'],
  [913, 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega'],
  [945, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'],
  [8592, 'larr uarr rarr darr harr'], [8656, 'lArr uArr rArr dArr hArr'], [8968, 'lceil rceil lfloor rfloor'], [8211, 'ndash mdash'], [8216, 'lsquo rsquo sbquo'], [8220, 'ldquo rdquo bdquo'],
  [8224, 'dagger Dagger bull'], [8204, 'zwnj zwj lrm rlm'], [8706, 'part exist'], [8711, 'nabla isin notin'], [8743, 'and or cap cup int'], [8834, 'sub sup nsub'], [8838, 'sube supe'],
];
const SINGLE = { quot: 34, amp: 38, apos: 39, lt: 60, gt: 62, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732, thetasym: 977, upsih: 978, piv: 982,
  ensp: 8194, emsp: 8195, thinsp: 8201, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254, frasl: 8260, euro: 8364, image: 8465, weierp: 8472,
  real: 8476, trade: 8482, alefsym: 8501, crarr: 8629, forall: 8704, empty: 8709, ni: 8715, prod: 8719, sum: 8721, minus: 8722, lowast: 8727, radic: 8730, prop: 8733, infin: 8734, ang: 8736,
  there4: 8756, sim: 8764, cong: 8773, asymp: 8776, ne: 8800, equiv: 8801, le: 8804, ge: 8805, oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901, lang: 10216, rang: 10217, loz: 9674,
  spades: 9824, clubs: 9827, hearts: 9829, diams: 9830, check: 10003, cross: 10007, starf: 9733, star: 9734, half: 189, hyphen: 8208, dash: 8208, laquo: 171, raquo: 187 };
const NAMED = new Map(Object.entries(SINGLE));
for (const [from, names] of RUNS) names.split(' ').forEach((n, i) => { if (n !== '-') NAMED.set(n, from + i); });

// The text with every entity as its character: named ones of the list above, and numbered ones (&#8594; &#x2192;).
// One pass, so that "&amp;lt;" becomes "&lt;" and not "<". An entity that is not known stays as it is.
export const unesc = t => String(t).replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g, (all, e) => {
  if (e[0] !== '#') return NAMED.has(e) ? String.fromCodePoint(NAMED.get(e)) : all;
  const c = /^#[xX]/.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return c > 0 && c <= 0x10FFFF && !(c >= 0xD800 && c <= 0xDFFF) ? String.fromCodePoint(c) : all;
});
