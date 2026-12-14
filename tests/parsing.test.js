'use strict';

const assert = require('assert');
const Parsing = require('../js/parsing.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS - ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL - ' + name);
    console.log('       ' + e.message);
  }
}

// ---- CSV tokenizer ----
test('parseCsvRows splits plain and quoted fields, including embedded commas', function () {
  const rows = Parsing.parseCsvRows('a,b,c\n1,"2,000",3\n');
  assert.deepStrictEqual(rows, [['a', 'b', 'c'], ['1', '2,000', '3']]);
});

test('parseCsvRows handles escaped quotes inside a quoted field', function () {
  const rows = Parsing.parseCsvRows('desc\n"He said ""hi"""\n');
  assert.deepStrictEqual(rows, [['desc'], ['He said "hi"']]);
});

test('parseCsvRows ignores a trailing blank line', function () {
  const rows = Parsing.parseCsvRows('a,b\n1,2\n\n');
  assert.strictEqual(rows.length, 2);
});

// ---- Column detection ----
test('detectInvoiceColumns finds columns under common header spellings', function () {
  const cols = Parsing.detectInvoiceColumns(['Invoice #', 'Patient Name', 'Invoice Date', 'Amount Due']);
  assert.strictEqual(cols.invoiceNumber, 0);
  assert.strictEqual(cols.payer, 1);
  assert.strictEqual(cols.date, 2);
  assert.strictEqual(cols.amount, 3);
});

test('detectBankColumns finds date, description and amount under bank-style headers', function () {
  const cols = Parsing.detectBankColumns(['Posted Date', 'Memo', 'Transaction Amount']);
  assert.strictEqual(cols.date, 0);
  assert.strictEqual(cols.description, 1);
  assert.strictEqual(cols.amount, 2);
});

test('an unrecognized header returns -1 so the UI can prompt the user', function () {
  const cols = Parsing.detectBankColumns(['Column A', 'Column B', 'Column C']);
  assert.strictEqual(cols.date, -1);
});

// ---- Number format detection ----
test('detects US format from comma-grouped, dot-decimal values', function () {
  assert.strictEqual(Parsing.detectNumberFormat(['1,240.00', '85.50', '310.00']), 'US');
});

test('detects EU format from dot-grouped, comma-decimal values', function () {
  assert.strictEqual(Parsing.detectNumberFormat(['1.240,00', '85,50', '310,00']), 'EU');
});

test('plain decimals with no grouping still resolve to a format by their separator', function () {
  assert.strictEqual(Parsing.detectNumberFormat(['85.50', '310.00']), 'US');
  assert.strictEqual(Parsing.detectNumberFormat(['85,50', '310,00']), 'EU');
});

test('a bare three-digit-group value with no other evidence is left ambiguous', function () {
  assert.strictEqual(Parsing.detectNumberFormat(['1.240']), 'ambiguous');
});

// ---- parseAmount ----
test('parseAmount reads US and EU formatted values given the chosen format', function () {
  assert.strictEqual(Parsing.parseAmount('1,600.00', 'US'), 1600.0);
  assert.strictEqual(Parsing.parseAmount('1.600,00', 'EU'), 1600.0);
  assert.strictEqual(Parsing.parseAmount('85.50', 'US'), 85.5);
});

test('parseAmount treats parentheses as negative (common bank export convention)', function () {
  assert.strictEqual(Parsing.parseAmount('(45.00)', 'US'), -45.0);
});

// ---- Date format detection ----
test('a day over 12 in the first position means DD/MM/YYYY', function () {
  assert.strictEqual(Parsing.detectDateFormat(['25/03/2025', '01/01/2025']), 'DMY');
});

test('a day over 12 in the second position means MM/DD/YYYY', function () {
  assert.strictEqual(Parsing.detectDateFormat(['03/25/2025', '01/01/2025']), 'MDY');
});

test('ISO dates are recognized directly', function () {
  assert.strictEqual(Parsing.detectDateFormat(['2025-03-25']), 'ISO');
});

test('all-ambiguous dates (day <= 12 everywhere) are reported as ambiguous', function () {
  assert.strictEqual(Parsing.detectDateFormat(['01/02/2025', '03/04/2025']), 'ambiguous');
});

// ---- parseDate ----
test('parseDate converts MDY and DMY to ISO correctly', function () {
  assert.strictEqual(Parsing.parseDate('03/25/2025', 'MDY'), '2025-03-25');
  assert.strictEqual(Parsing.parseDate('25/03/2025', 'DMY'), '2025-03-25');
});

test('parseDate rejects a calendar-invalid date like Feb 30', function () {
  assert.strictEqual(Parsing.parseDate('02/30/2025', 'MDY'), null);
});

test('parseDate passes through an already-ISO date', function () {
  assert.strictEqual(Parsing.parseDate('2025-03-25', 'MDY'), '2025-03-25');
});

// ---- Row validation ----
test('buildInvoices separates valid rows from rows with clear per-row errors', function () {
  const rows = [
    ['INV1', 'Jane Doe', '03/01/2025', '120.00'],
    ['', 'Missing Number', '03/02/2025', '50.00'],
    ['INV3', 'Bad Date', '13/40/2025', '75.00'],
    ['INV4', 'Bad Amount', '03/04/2025', 'oops'],
  ];
  const mapping = { invoiceNumber: 0, payer: 1, date: 2, amount: 3 };
  const result = Parsing.buildInvoices(rows, mapping, 'US', 'MDY');
  assert.strictEqual(result.valid.length, 1);
  assert.strictEqual(result.valid[0].invoiceNumber, 'INV1');
  assert.strictEqual(result.errors.length, 3);
  assert.ok(result.errors.some((e) => e.reason.includes('missing invoice number')));
  assert.ok(result.errors.some((e) => e.reason.includes('unreadable date')));
  assert.ok(result.errors.some((e) => e.reason.includes('unreadable amount')));
});

test('buildBankLines reports row numbers that account for the header row', function () {
  const rows = [
    ['03/01/2025', 'Good row', '100.00'],
    ['not-a-date', 'Bad row', '50.00'],
  ];
  const mapping = { date: 0, description: 1, amount: 2 };
  const result = Parsing.buildBankLines(rows, mapping, 'US', 'MDY');
  assert.strictEqual(result.valid.length, 1);
  assert.strictEqual(result.errors.length, 1);
  assert.strictEqual(result.errors[0].row, 3); // header is row 1, bad data row is row 3
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exit(1);
}
