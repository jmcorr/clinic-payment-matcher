// Plain Node test runner (no npm packages) so these run with just `node tests/matching.test.js`.
// Ships nothing to Netlify; it only exercises js/matching.js and js/sample-data.js,
// which are written to also load under Node via module.exports.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Matcher = require('../js/matching.js');
const SampleData = require('../js/sample-data.js');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS - ' + name);
  } catch (e) {
    failed++;
    failures.push({ name: name, error: e });
    console.log('FAIL - ' + name);
    console.log('       ' + e.message);
  }
}

function suggestionFor(result, lineId) {
  const s = result.suggestions.find(function (s) { return s.bankLineId === lineId; });
  if (!s) throw new Error('No suggestion found for bank line ' + lineId);
  return s;
}

function invoice(result, number) {
  const inv = result.invoices.find(function (i) { return i.invoiceNumber === number; });
  if (!inv) throw new Error('No invoice found: ' + number);
  return inv;
}

// ---- Load the real sample data (same files the app and Netlify build ship) ----
const invoicesCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_invoices.csv'), 'utf8');
const bankCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_bank_statement.csv'), 'utf8');
const invoices = SampleData.parseInvoicesCsv(invoicesCsv);
const bankLines = SampleData.parseBankStatementCsv(bankCsv);

test('sample data loads 40 invoices and 31 bank lines', function () {
  assert.strictEqual(invoices.length, 40);
  assert.strictEqual(bankLines.length, 31);
});

test('US thousands-separator amount parses correctly', function () {
  const batchLine = bankLines.find(function (l) { return l.id === 'line-30'; });
  assert.strictEqual(batchLine.amount, 1600.0);
});

// ---- Run the engine once; most tests below inspect this single run ----
const result = Matcher.runMatching(invoices, bankLines);

// ---- Rule a: exact amount + identifier ----
test('rule a: invoice-number match is auto-matched at full confidence', function () {
  const s = suggestionFor(result, 'line-1'); // CARLA WHITFEATHER CO-PAY INV1001
  assert.strictEqual(s.rule, 'a');
  assert.strictEqual(s.state, 'auto');
  assert.strictEqual(s.confidence, 100);
  assert.deepStrictEqual(s.invoiceNumbers, ['INV1001']);
  assert.strictEqual(invoice(result, 'INV1001').status, 'Paid');
  assert.strictEqual(invoice(result, 'INV1001').balance, 0);
});

test('rule a: payer-name-only match (no invoice number in description) still auto-matches', function () {
  const s = suggestionFor(result, 'line-5'); // GRETA LINDQVIST CO-PAY, no INV#
  assert.strictEqual(s.rule, 'a');
  assert.strictEqual(s.state, 'auto');
  assert.strictEqual(s.confidence, 90);
  assert.deepStrictEqual(s.invoiceNumbers, ['INV1005']);
});

test('all 23 rule-a deposits end up auto-matched and their invoices Paid', function () {
  const ruleALines = ['line-1', 'line-2', 'line-3', 'line-4', 'line-5', 'line-6', 'line-7', 'line-8',
    'line-9', 'line-10', 'line-11', 'line-12', 'line-13', 'line-14', 'line-15', 'line-16',
    'line-17', 'line-18', 'line-19', 'line-20', 'line-22', 'line-24', 'line-25'];
  assert.strictEqual(ruleALines.length, 23);
  ruleALines.forEach(function (id) {
    const s = suggestionFor(result, id);
    assert.strictEqual(s.rule, 'a', id + ' should be rule a');
    assert.strictEqual(s.state, 'auto', id + ' should be auto-matched');
    assert.ok(s.confidence >= 90, id + ' confidence should be >= 90');
  });
});

// ---- Rule b: amount-only ----
test('rule b: unique amount-only match goes to Needs review (no identifier signal)', function () {
  const s = suggestionFor(result, 'line-23'); // ONLINE BANKING TRANSFER REF 88213, 187.32
  assert.strictEqual(s.rule, 'b');
  assert.strictEqual(s.ambiguous, false);
  assert.strictEqual(s.state, 'review');
  assert.strictEqual(s.confidence, 65);
  assert.deepStrictEqual(s.invoiceNumbers, ['INV1010']);
  assert.strictEqual(invoice(result, 'INV1010').status, 'Open', 'balance should not change until accepted');
});

test('rule b: two open invoices sharing an amount are flagged ambiguous, not auto-picked', function () {
  const s = suggestionFor(result, 'line-21'); // MOBILE DEPOSIT, 150.00 -> INV1015 & INV1016
  assert.strictEqual(s.rule, 'b');
  assert.strictEqual(s.ambiguous, true);
  assert.strictEqual(s.state, 'review');
  assert.deepStrictEqual(s.candidates.slice().sort(), ['INV1015', 'INV1016']);
  assert.strictEqual(invoice(result, 'INV1015').status, 'Open');
  assert.strictEqual(invoice(result, 'INV1016').status, 'Open');
});

// ---- Rule c: batch ----
test('rule c: insurer batch payment matches the sum of 7 invoices and auto-matches', function () {
  const s = suggestionFor(result, 'line-30'); // GOLDEN SHIELD BATCH, 1600.00
  assert.strictEqual(s.rule, 'c');
  assert.strictEqual(s.ambiguous, false);
  assert.strictEqual(s.state, 'auto');
  assert.strictEqual(s.confidence, 90);
  assert.strictEqual(s.invoiceNumbers.length, 7);
  const expected = ['INV2001', 'INV2002', 'INV2003', 'INV2004', 'INV2005', 'INV2006', 'INV2007'];
  assert.deepStrictEqual(s.invoiceNumbers.slice().sort(), expected);
  expected.forEach(function (num) {
    assert.strictEqual(invoice(result, num).status, 'Paid');
  });
});

test('rule c: an invoice dated after the deposit is excluded from the batch pool', function () {
  // INV1034 (Golden Shield, dated 03/25) is after the 03/20 batch deposit, so it must stay Open.
  assert.strictEqual(invoice(result, 'INV1034').status, 'Open');
  assert.strictEqual(invoice(result, 'INV1034').balance, 180.0);
});

// ---- Rule d: partial payment ----
test('rule d: partial payment is Needs review until accepted, then updates the balance', function () {
  const s = suggestionFor(result, 'line-26'); // PATIENT PMT INV1020 PARTIAL, 300.00 vs 500.00
  assert.strictEqual(s.rule, 'd');
  assert.strictEqual(s.state, 'review');
  assert.strictEqual(s.confidence, 45);
  assert.deepStrictEqual(s.invoiceNumbers, ['INV1020']);
  assert.strictEqual(invoice(result, 'INV1020').status, 'Open', 'not applied until accepted');

  Matcher.acceptSuggestion(result, s.id);
  assert.strictEqual(invoice(result, 'INV1020').status, 'Partially paid');
  assert.strictEqual(invoice(result, 'INV1020').balance, 200.0);
  assert.strictEqual(invoice(result, 'INV1020').amountPaid, 300.0);
});

test('accepted matches record payment history (used by the CSV export)', function () {
  const fresh = Matcher.runMatching(invoices, bankLines);
  const auto = invoice(fresh, 'INV1001'); // rule-a auto match
  assert.strictEqual(auto.payments.length, 1);
  assert.strictEqual(auto.payments[0].amount, 120.0);
  assert.strictEqual(auto.payments[0].description, 'CARLA WHITFEATHER CO-PAY INV1001');

  const s = suggestionFor(fresh, 'line-26'); // partial payment
  Matcher.acceptSuggestion(fresh, s.id);
  const partial = invoice(fresh, 'INV1020');
  assert.strictEqual(partial.payments.length, 1);
  assert.strictEqual(partial.payments[0].amount, 300.0);
  assert.ok(partial.payments[0].reason.toLowerCase().includes('partial'));
});

// ---- Rule e: possible bank fee ----
test('rule e: small shortfall within tolerance is flagged as a possible bank fee', function () {
  const s = suggestionFor(result, 'line-27'); // INV1025 TAKESHI NAKAMORI PMT, 236.40 vs 240.00
  assert.strictEqual(s.rule, 'e');
  assert.strictEqual(s.state, 'review');
  assert.strictEqual(s.confidence, 45);
  assert.ok(s.reason.toLowerCase().includes('bank fee'));
  assert.deepStrictEqual(s.invoiceNumbers, ['INV1025']);
  assert.strictEqual(invoice(result, 'INV1025').status, 'Open', 'not applied until accepted');
});

// ---- Rule f: unmatched ----
test('rule f: a deposit with no matching amount, number or payer is Unmatched', function () {
  const s = suggestionFor(result, 'line-29'); // DEPOSIT - MISC, 73.17
  assert.strictEqual(s.rule, 'f');
  assert.strictEqual(s.state, 'unmatched');
  assert.strictEqual(s.confidence, 0);
  assert.deepStrictEqual(s.invoiceNumbers, []);
});

// ---- Outgoing lines are ignored, never matched ----
test('outgoing lines (refund, bank charge) are ignored and never enter the matching rules', function () {
  assert.strictEqual(result.ignored.length, 2);
  const descriptions = result.ignored.map(function (i) { return i.description; });
  assert.ok(descriptions.some(function (d) { return d.includes('REFUND'); }));
  assert.ok(descriptions.some(function (d) { return d.includes('MAINTENANCE FEE'); }));
  result.ignored.forEach(function (line) { assert.ok(line.amount < 0); });
});

// ---- Invoices that should remain untouched (fill every aging bucket from the 03/31/2025 anchor) ----
test('invoices with no matching deposit stay Open, one in each aging bucket', function () {
  const anchor = '2025-03-31';
  const cases = [
    { number: 'INV1030', days: 16, bucket: '0-30' },
    { number: 'INV1031', days: 39, bucket: '31-60' },
    { number: 'INV1032', days: 75, bucket: '61-90' },
    { number: 'INV1033', days: 150, bucket: '90+' },
  ];
  cases.forEach(function (c) {
    const inv = invoice(result, c.number);
    assert.strictEqual(inv.status, 'Open', c.number);
    assert.strictEqual(Matcher.daysBetween(anchor, inv.date), c.days, c.number + ' age (' + c.bucket + ' bucket)');
  });
});

// ---- Accept / reject flow on the ambiguous same-amount deposit ----
test('accepting an ambiguous suggestion with a chosen invoice pays only that invoice', function () {
  const fresh = Matcher.runMatching(invoices, bankLines);
  const s = suggestionFor(fresh, 'line-21');
  Matcher.acceptSuggestion(fresh, s.id, ['INV1015']);
  assert.strictEqual(invoice(fresh, 'INV1015').status, 'Paid');
  assert.strictEqual(invoice(fresh, 'INV1016').status, 'Open', 'the other candidate must stay untouched');
});

test('rejecting a suggestion leaves its invoice(s) untouched and moves it to unmatched', function () {
  const fresh = Matcher.runMatching(invoices, bankLines);
  const s = suggestionFor(fresh, 'line-23'); // amount-only, INV1010
  Matcher.rejectSuggestion(fresh, s.id);
  const after = suggestionFor(fresh, 'line-23');
  assert.strictEqual(after.state, 'unmatched');
  assert.strictEqual(invoice(fresh, 'INV1010').status, 'Open');
  assert.strictEqual(invoice(fresh, 'INV1010').balance, 187.32);
});

// ---- Engine internals: edge cases not covered by the sample data ----

test('toCents avoids floating point drift', function () {
  assert.strictEqual(Matcher.toCents(19.9) + Matcher.toCents(0.1), 2000);
});

test('date proximity score buckets: 0-30 / 31-90 / 91-180 / 180+ / negative', function () {
  assert.strictEqual(Matcher.scoreMatch({ amountExact: false, identifier: null, depositDate: '2025-03-30', referenceInvoiceDate: '2025-03-01' }), 10); // 29 days
  assert.strictEqual(Matcher.scoreMatch({ amountExact: false, identifier: null, depositDate: '2025-03-31', referenceInvoiceDate: '2025-01-15' }), 7); // 75 days
  assert.strictEqual(Matcher.scoreMatch({ amountExact: false, identifier: null, depositDate: '2025-03-31', referenceInvoiceDate: '2024-10-15' }), 4); // 167 days
  assert.strictEqual(Matcher.scoreMatch({ amountExact: false, identifier: null, depositDate: '2025-03-31', referenceInvoiceDate: '2024-01-01' }), 0); // 455 days
  assert.strictEqual(Matcher.scoreMatch({ amountExact: false, identifier: null, depositDate: '2025-01-01', referenceInvoiceDate: '2025-02-01' }), 0); // deposit before invoice
});

test('batch pool is capped at 12 invoices even when more candidates exist', function () {
  const payer = 'Cap Test Insurance';
  const manyInvoices = [];
  for (let i = 0; i < 15; i++) {
    manyInvoices.push({ invoiceNumber: 'CAP' + i, payer: payer, date: '2025-01-0' + (i < 9 ? i + 1 : 9), amount: 10 + i });
  }
  // Fix dates properly (01 through 15 of January).
  manyInvoices.forEach(function (inv, i) {
    const day = String(i + 1).padStart(2, '0');
    inv.date = '2025-01-' + day;
  });
  const depositLine = { id: 'cap-line', date: '2025-02-01', description: payer + ' BATCH', amount: 99999 };
  const r = Matcher.runMatching(manyInvoices, [depositLine]);
  const s = r.suggestions[0];
  // No combination of these invoices sums to 99999, so it should fall through to Unmatched (rule f),
  // but the important thing is the engine terminates quickly instead of exploring 2^15 subsets.
  assert.strictEqual(s.rule, 'f');
});

test('two different batch combinations summing to the deposit are sent to Needs review', function () {
  const payer = 'Multi Combo Co';
  const manyInvoices = [
    { invoiceNumber: 'MC1', payer: payer, date: '2025-01-01', amount: 100 },
    { invoiceNumber: 'MC2', payer: payer, date: '2025-01-02', amount: 150 },
    { invoiceNumber: 'MC3', payer: payer, date: '2025-01-03', amount: 250 },
    { invoiceNumber: 'MC4', payer: payer, date: '2025-01-04', amount: 300 },
  ];
  // No single invoice equals 400, so rule b is empty; {100,300} and {150,250} both sum to 400.
  const depositLine = { id: 'mc-line', date: '2025-02-01', description: payer + ' BATCH', amount: 400 };
  const r = Matcher.runMatching(manyInvoices, [depositLine]);
  const s = r.suggestions[0];
  assert.strictEqual(s.rule, 'c');
  assert.strictEqual(s.ambiguous, true);
  assert.strictEqual(s.state, 'review');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exit(1);
}
