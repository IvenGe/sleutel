'use strict';
// What the privacy mask finds without a model (web/app/features/mask.js): phone numbers however they are written, other
// long numbers (cards, accounts, national numbers), and the numbers that are none of those (dates, amounts, decimals,
// times). Those lines of mask.js need no page: they run here in node:vm on their own, as the browser runs them.
//   node --test test/unit/mask-phone.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'mask.js'), 'utf8');
// The lines between the two marks of mask.js, run in a context of their own. They give valuesIn(text, put), which hands
// each value it finds to put(kind, value) and puts what that gives in its place.
function patterns() {
  const m = /\/\* ---- what is found without a model[^\n]*\n([\s\S]*?)\n\/\* ---- \(end of what is found without a model\) ---- \*\//.exec(SRC);
  assert.ok(m, 'mask.js marks the lines that find values without a model');
  const ctx = vm.createContext({});
  vm.runInContext(m[1] + '\nthis.valuesIn = valuesIn;', ctx);
  return ctx.valuesIn;
}
// The text as a cloud model gets it: each value is ⟦KIND-n⟧, counted per kind, the same value the same placeholder.
function masked(text) {
  const seen = new Map(), count = {};
  return patterns()(text, (kind, real) => {
    if (!seen.has(real)) { count[kind] = (count[kind] || 0) + 1; seen.set(real, `⟦${kind}-${count[kind]}⟧`); }
    return seen.get(real);
  });
}

test('a phone number is found however its groups are split, also right after a sign', () => {
  assert.equal(masked('Call +32 475 12 34 56 today.'), 'Call ⟦PHONE-1⟧ today.');
  assert.equal(masked('phone 0475 12 34 56'), 'phone ⟦PHONE-1⟧');
  assert.equal(masked('Ring 0032 475 12 34 56, or 02-123-45-67.'), 'Ring ⟦PHONE-1⟧, or ⟦PHONE-2⟧.');
  assert.equal(masked('Call 0475/12.34.56 or tel:0475123456 today.'), 'Call ⟦PHONE-1⟧ or tel:⟦PHONE-2⟧ today.');
  assert.equal(masked('Office (02) 123 45 67, mobile:+32475123456'), 'Office ⟦PHONE-1⟧, mobile:⟦PHONE-2⟧');
  // a number of the United States, which starts with neither + nor 0
  assert.equal(masked('Call 555-123-4567 or (555) 123-4567.'), 'Call ⟦PHONE-1⟧ or ⟦PHONE-2⟧.');
  assert.equal(masked('Call 1-800-555-1234 or +1 (800) 555-1234.'), 'Call ⟦PHONE-1⟧ or ⟦PHONE-2⟧.');
  // all of it, in as many groups as it is written
  assert.equal(masked('Ring 00 32 475 12 34 56 now.'), 'Ring ⟦PHONE-1⟧ now.');
});

test('a card, account or national number, or a phone number without + or 0, is hidden too', () => {
  for (const n of ['4111 1111 1111 1111', '4111-1111-1111-1111', '4111111111111111', '3782 822463 10005', '4000 0566 5566 5556', '4111 1111 1111 1111 111',
    '123-45-6789', '85.07.30-033.28', '85073003328', '123-4567890-12', '123456782', '2026/0412/3456',
    '32 475 12 34 56', '475 12 34 56']) assert.equal(masked(`It is ${n}, I think.`), 'It is ⟦NUMBER-1⟧, I think.', n);
  assert.equal(masked('Card 4111 1111 1111 1111 exp 12/27, SSN 123-45-6789.'), 'Card ⟦NUMBER-1⟧ exp 12/27, SSN ⟦NUMBER-2⟧.');
});

test('dates, amounts, decimals, times, lists and short numbers are not phone numbers', () => {
  for (const text of ['Due 2026-12-03.', 'Due 03.12.2026.', 'Due 12/03/2026 or 3-12-2026.',
    'A sum of 12.500.000 euro.', 'A sum of 125.000.000,50 euro.', 'At 1733241600 it started.', 'At 1733241600000 ms.',
    'Pi is 3.14159265 and p is 0.123456789 or 0,123456789.', 'Room 012 34 56.', 'Version 2.10.2026', 'Order 20261203 of 2026/12/03 at 10:00.',
    'ISBN 978-3-16-148410-0', 'v1.2.3456789012', 'GPS 51.0543, 3.7174', 'Totals:\n12000\n13500\n15000\n']) assert.equal(masked(text), text);
  // a date stays, and the phone number right after it is still found
  assert.equal(masked('On 03.12.2026 call 0475 12 34 56.'), 'On 03.12.2026 call ⟦PHONE-1⟧.');
  assert.equal(masked('03.12.2026 0475 12 34 56'), '03.12.2026 ⟦PHONE-1⟧');
});

test('an account, VAT, company number or address of a server is not taken for a phone number', () => {
  assert.equal(masked('Pay to BE68 5390 0754 7034, server 192.168.1.20, VAT BE 0123.456.789, company 0456.789.123, call 0475 12 34 56.'),
    'Pay to ⟦IBAN-1⟧, server ⟦IP-1⟧, VAT ⟦VAT-1⟧, company ⟦COMPANYNR-1⟧, call ⟦PHONE-1⟧.');
  assert.equal(masked('Mail jan.peeters@voorbeeld.be for Acme Holding NV.'), 'Mail ⟦EMAIL-1⟧ for ⟦ORG-1⟧.');
  assert.equal(masked('mailto:jan@x.be, or x@y@z.com'), 'mailto:⟦EMAIL-1⟧, or x@⟦EMAIL-2⟧');
});

test('a long token or a long row of numbers is read in a moment', () => {
  // Every message goes through these lines while the mask is on: a pasted key or data must not hold the page up.
  const long = ['eyJhbGciOiJIUzI1NiJ9-'.repeat(10000), '12.'.repeat(100000), '1-'.repeat(100000), '12 '.repeat(100000), '1234567890'.repeat(10000) + 'x'];
  for (const text of long) {
    const t0 = Date.now();
    masked(text);
    assert.ok(Date.now() - t0 < 1500, `${text.slice(0, 12)}… took ${Date.now() - t0} ms`);
  }
});
