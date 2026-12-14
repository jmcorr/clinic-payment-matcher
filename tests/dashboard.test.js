'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const Matcher = require('../js/matching.js');
const SampleData = require('../js/sample-data.js');
const Dashboard = require('../js/dashboard.js');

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

test('anchor date is the latest date in the bank statement (03/31/2025)', function () {
  const dash = Dashboard.computeDashboard(result.invoices, bankLines);
  assert.strictEqual(dash.anchorDate, '2025-03-31');
});

test('summary totals: invoiced = collected + outstanding', function () {
  const dash = Dashboard.computeDashboard(result.invoices, bankLines);
  const sum = dash.summary;
  assert.strictEqual(round2(sum.totalCollected + sum.totalOutstanding), sum.totalInvoiced);
  // All 40 sample invoices total:
  const expectedTotal = invoices.reduce((acc, i) => acc + i.amount, 0);
  assert.strictEqual(round2(sum.totalInvoiced), round2(expectedTotal));
});

test('outstanding by payer only includes invoices with a balance, sorted descending', function () {
  const dash = Dashboard.computeDashboard(result.invoices, bankLines);
  const byPayer = dash.outstandingByPayer;
  // Fully paid payers (e.g. Carla Whitfeather) must not appear.
  assert.ok(!byPayer.some((p) => p.payer === 'Carla Whitfeather'));
  // Open invoices must appear: Golden Shield Health Insurance has INV1034 open (180.00).
  const golden = byPayer.find((p) => p.payer === 'Golden Shield Health Insurance');
  assert.ok(golden, 'Golden Shield should have outstanding balance from INV1034');
  assert.strictEqual(golden.outstanding, 180.0);
  // Sorted descending.
  for (let i = 1; i < byPayer.length; i++) {
    assert.ok(byPayer[i - 1].outstanding >= byPayer[i].outstanding);
  }
});

test('aging buckets place invoices correctly relative to a fixed anchor date', function () {
  // Isolated from the real sample data (whose bucket contents depend on which Needs-review
  // items a user has accepted); this tests only the bucketing boundaries themselves.
  const anchor = '2025-03-31';
  const synthInvoices = [
    { invoiceNumber: 'A', payer: 'P1', date: '2025-03-15', amount: 160, amountPaid: 0, balance: 160, status: 'Open', payments: [] }, // 16 days
    { invoiceNumber: 'B', payer: 'P1', date: '2025-02-20', amount: 210, amountPaid: 0, balance: 210, status: 'Open', payments: [] }, // 39 days
    { invoiceNumber: 'C', payer: 'P2', date: '2025-01-15', amount: 275, amountPaid: 0, balance: 275, status: 'Open', payments: [] }, // 75 days
    { invoiceNumber: 'D', payer: 'P2', date: '2024-11-01', amount: 340, amountPaid: 0, balance: 340, status: 'Open', payments: [] }, // 150 days
    { invoiceNumber: 'E', payer: 'P3', date: '2025-03-01', amount: 999, amountPaid: 999, balance: 0, status: 'Paid', payments: [] }, // paid, excluded
  ];
  const buckets = Dashboard.agingBuckets(synthInvoices, anchor);
  const find = (label) => buckets.find((b) => b.label === label);
  assert.strictEqual(find('0-30 days').count, 1);
  assert.strictEqual(find('0-30 days').total, 160.0);
  assert.strictEqual(find('31-60 days').count, 1);
  assert.strictEqual(find('31-60 days').total, 210.0);
  assert.strictEqual(find('61-90 days').count, 1);
  assert.strictEqual(find('61-90 days').total, 275.0);
  assert.strictEqual(find('90+ days').count, 1);
  assert.strictEqual(find('90+ days').total, 340.0);
});

test('time saved scales with an editable minutes-per-line assumption', function () {
  const dashDefault = Dashboard.computeDashboard(result.invoices, bankLines);
  assert.strictEqual(dashDefault.timeSaved.minutesPerLine, 3);
  assert.strictEqual(dashDefault.timeSaved.totalMinutes, 31 * 3);

  const dashCustom = Dashboard.computeDashboard(result.invoices, bankLines, { minutesPerLine: 5 });
  assert.strictEqual(dashCustom.timeSaved.totalMinutes, 31 * 5);
});

test('an empty bank statement has no anchor date and empty aging buckets', function () {
  const dash = Dashboard.computeDashboard(result.invoices, []);
  assert.strictEqual(dash.anchorDate, null);
  dash.agingBuckets.forEach((b) => assert.strictEqual(b.count, 0));
});

function round2(n) {
  return Math.round(n * 100) / 100;
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exit(1);
}
