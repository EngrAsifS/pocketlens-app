// Run: node tools/bank-grabber/test/redact-core.test.mjs
import assert from 'node:assert/strict';
import { redactText, guessBank } from '../redact-core.mjs';

const sample = `Canadian Tire Bank   Triangle Mastercard
JANE Q TESTER
45 Birchwood Crescent
Oakville ON L6H 3K2
Account Number: 5254 1234 5678 9012
Card ending in 1234   XXXX XXXX XXXX 1234
Statement Date: Mar 15, 2024   Previous Balance $1,234.56
Mar 02  Mar 04  COSTCO WHOLESALE #535 OAKVILLE ON   145.67
2024-03-07  E-TRANSFER REF 1234567890  12345.67
Period 2024-03   Transit 00123  Acct 1234-567   Call 1-800-459-6415
jane.tester@example.com  SIN 123 456 789
New Balance   $880.23`;

const { text } = redactText(sample, { words: ['Tester'] });
for (const secret of ['TESTER', 'Birchwood', 'L6H', '5254', '9012', '1234567890', '00123', '1234-567', '459-6415', 'example.com', '456 789']) {
  assert.ok(!text.includes(secret), `still contains ${secret}\n${text}`);
}
for (const keep of ['Canadian Tire Bank', 'Mar 15, 2024', '$1,234.56', 'COSTCO WHOLESALE #535 OAKVILLE ON', '145.67', '2024-03-07', '12345.67', 'Period 2024-03', '$880.23', 'ending in 1234']) {
  assert.ok(text.includes(keep), `lost ${keep}\n${text}`);
}
assert.equal(guessBank('PocketLens/scotia/x.pdf', ''), 'scotia');
assert.equal(guessBank('x.pdf', 'PC Financial Mastercard'), 'pc-financial');
console.log('redact-core: all checks passed');
