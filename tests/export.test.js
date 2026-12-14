'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Matcher = require('../js/matching.js');
const SampleData = require('../js/sample-data.js');
const Export = require('../js/export.js');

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

const invoicesCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_invoices.csv'), 'utf8');
const bankCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_bank_statement.csv'), 'utf8');
const invoices = SampleData.parseInvoicesCsv(invoicesCsv);
const bankLines = SampleData.parseBankStatementCsv(bankCsv);
const result = Matcher.runMatching(invoices, bankLines);

test('CSV export has one data row per invoice plus a header row', function () {
  const csv = Export.toCsv(result.invoices);
  const lines = csv.trim().split('\r\n');
  assert.strictEqual(lines.length, 1 + invoices.length);
  assert.strictEqual(lines[0], Export.HEADERS.join(','));
});

test('a paid invoice includes its matched deposit and reason', function () {
  const rows = Export.buildRows(result.invoices);
  const row = rows.find(function (r) { return r[0] === 'INV1001'; });
  assert.strictEqual(row[2], 'Paid');
  assert.strictEqual(row[4], '120.00'); // amount paid
  assert.strictEqual(row[5], '0.00'); // balance
  assert.ok(row[6].includes('CARLA WHITFEATHER CO-PAY INV1001'));
  assert.ok(row[7].toLowerCase().includes('match'));
});

test('an invoice with no deposit yet reports balance due and no match', function () {
  const rows = Export.buildRows(result.invoices);
  const row = rows.find(function (r) { return r[0] === 'INV1030'; });
  assert.strictEqual(row[2], 'Open');
  assert.strictEqual(row[5], '160.00');
  assert.strictEqual(row[6], '');
  assert.strictEqual(row[7], 'Not yet matched to a deposit.');
});

test('fields containing commas are quoted so the CSV stays valid', function () {
  const invWithComma = [{ invoiceNumber: 'X1', payer: 'Doe, Jane', date: '2025-01-01', amount: 10, amountPaid: 0, balance: 10, status: 'Open', payments: [] }];
  const csv = Export.toCsv(invWithComma);
  assert.ok(csv.includes('"Doe, Jane"'));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exit(1);
}
