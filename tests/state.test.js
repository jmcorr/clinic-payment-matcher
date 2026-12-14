// Covers the undo/reset wrapper around the matching engine (js/state.js).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const State = require('../js/state.js');
const SampleData = require('../js/sample-data.js');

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

function invoice(app, number) {
  return app.result.invoices.find(function (i) { return i.invoiceNumber === number; });
}

function suggestion(app, lineId) {
  return app.result.suggestions.find(function (s) { return s.bankLineId === lineId; });
}

const invoicesCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_invoices.csv'), 'utf8');
const bankCsv = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample_bank_statement.csv'), 'utf8');
const invoices = SampleData.parseInvoicesCsv(invoicesCsv);
const bankLines = SampleData.parseBankStatementCsv(bankCsv);

test('accept then undo restores the invoice to its pre-accept state', function () {
  const app = State.createApp(invoices, bankLines);
  const s = suggestion(app, 'line-26'); // partial payment, INV1020
  assert.strictEqual(invoice(app, 'INV1020').status, 'Open');
  State.accept(app, s.id);
  assert.strictEqual(invoice(app, 'INV1020').status, 'Partially paid');
  State.undo(app);
  assert.strictEqual(invoice(app, 'INV1020').status, 'Open');
  assert.strictEqual(invoice(app, 'INV1020').balance, 500.0);
});

test('reject then undo restores the suggestion to review state', function () {
  const app = State.createApp(invoices, bankLines);
  const s = suggestion(app, 'line-23'); // amount-only, INV1010
  State.reject(app, s.id);
  assert.strictEqual(suggestion(app, 'line-23').state, 'unmatched');
  State.undo(app);
  assert.strictEqual(suggestion(app, 'line-23').state, 'review');
});

test('undo snapshots are not corrupted by payments recorded after the snapshot', function () {
  const app = State.createApp(invoices, bankLines);
  const s = suggestion(app, 'line-26'); // partial payment, INV1020
  State.accept(app, s.id); // snapshot taken before this; INV1020 now has 1 payment
  const beforeUndo = invoice(app, 'INV1020').payments.length;
  assert.strictEqual(beforeUndo, 1);
  State.undo(app);
  assert.strictEqual(invoice(app, 'INV1020').payments.length, 0, 'undo should restore the pre-accept (unpaid) state');
});

test('undo with an empty stack is a no-op that returns false', function () {
  const app = State.createApp(invoices, bankLines);
  assert.strictEqual(State.undo(app), false);
});

test('reset discards all manual actions and recomputes from scratch', function () {
  const app = State.createApp(invoices, bankLines);
  State.accept(app, suggestion(app, 'line-26').id);
  State.reject(app, suggestion(app, 'line-23').id);
  State.reset(app);
  assert.strictEqual(invoice(app, 'INV1020').status, 'Open');
  assert.strictEqual(suggestion(app, 'line-23').state, 'review');
  assert.strictEqual(app.undoStack.length, 0);
});

test('manualMatch applies a chosen invoice to an unmatched deposit', function () {
  const app = State.createApp(invoices, bankLines);
  const s = suggestion(app, 'line-29'); // unmatched, 73.17
  assert.strictEqual(s.state, 'unmatched');
  assert.strictEqual(invoice(app, 'INV1031').status, 'Open');
  State.manualMatch(app, s.id, ['INV1031']); // INV1031 is open at 210.00, unrelated to this deposit
  assert.strictEqual(suggestion(app, 'line-29').state, 'matched');
  assert.strictEqual(invoice(app, 'INV1031').status, 'Partially paid');
  assert.strictEqual(invoice(app, 'INV1031').balance, 136.83);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) {
  process.exit(1);
}
