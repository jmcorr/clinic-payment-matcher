(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicExport = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var HEADERS = ['Invoice Number', 'Payer', 'Status', 'Invoice Amount', 'Amount Paid', 'Balance', 'Matched Deposit', 'Reason'];

  function csvField(value) {
    var s = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function matchedDepositText(inv) {
    if (!inv.payments.length) return '';
    return inv.payments
      .map(function (p) { return p.date + ' — ' + p.description + ' (' + p.amount.toFixed(2) + ')'; })
      .join('; ');
  }

  function reasonText(inv) {
    if (!inv.payments.length) return 'Not yet matched to a deposit.';
    var reasons = inv.payments.map(function (p) { return p.reason; }).filter(Boolean);
    var unique = reasons.filter(function (r, i) { return reasons.indexOf(r) === i; });
    return unique.join('; ');
  }

  function buildRows(invoices) {
    return invoices.map(function (inv) {
      return [
        inv.invoiceNumber,
        inv.payer,
        inv.status,
        inv.amount.toFixed(2),
        inv.amountPaid.toFixed(2),
        inv.balance.toFixed(2),
        matchedDepositText(inv),
        reasonText(inv),
      ];
    });
  }

  function toCsv(invoices) {
    var lines = [HEADERS.map(csvField).join(',')];
    buildRows(invoices).forEach(function (row) {
      lines.push(row.map(csvField).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  return {
    HEADERS: HEADERS,
    buildRows: buildRows,
    toCsv: toCsv,
  };
});
