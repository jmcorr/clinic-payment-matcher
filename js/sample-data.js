(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicSampleData = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Minimal CSV line splitter that understands double-quoted fields (needed for "1,600.00").
  function splitCsvLine(line) {
    var fields = [];
    var current = '';
    var inQuotes = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    fields.push(current);
    return fields;
  }

  function parseCsv(text) {
    var lines = text.replace(/\r\n/g, '\n').split('\n').filter(function (l) { return l.length > 0; });
    return lines.map(splitCsvLine);
  }

  // The bundled sample CSVs are always MM/DD/YYYY with optional US thousands separators.
  function mdyToIso(mdy) {
    var parts = mdy.split('/');
    var mm = parts[0].padStart(2, '0');
    var dd = parts[1].padStart(2, '0');
    var yyyy = parts[2];
    return yyyy + '-' + mm + '-' + dd;
  }

  function parseUsAmount(str) {
    return parseFloat(String(str).replace(/,/g, ''));
  }

  function parseInvoicesCsv(text) {
    var rows = parseCsv(text);
    rows.shift(); // header
    return rows.map(function (row) {
      return {
        invoiceNumber: row[0].trim(),
        payer: row[1].trim(),
        date: mdyToIso(row[2].trim()),
        amount: parseUsAmount(row[3]),
      };
    });
  }

  function parseBankStatementCsv(text) {
    var rows = parseCsv(text);
    rows.shift(); // header
    return rows.map(function (row, index) {
      return {
        id: 'line-' + (index + 1),
        date: mdyToIso(row[0].trim()),
        description: row[1].trim(),
        amount: parseUsAmount(row[2]),
      };
    });
  }

  return {
    parseCsv: parseCsv,
    mdyToIso: mdyToIso,
    parseUsAmount: parseUsAmount,
    parseInvoicesCsv: parseInvoicesCsv,
    parseBankStatementCsv: parseBankStatementCsv,
  };
});
