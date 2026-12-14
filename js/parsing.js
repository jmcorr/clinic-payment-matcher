(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicParsing = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- Generic CSV tokenizer (handles double-quoted fields, embedded commas/quotes) ----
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

  function parseCsvRows(text) {
    var lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    return lines.map(splitCsvLine);
  }

  // ---- Column detection heuristics ----
  var HEADER_HINTS = {
    invoiceNumber: ['invoice number', 'invoice no', 'invoice #', 'invoice', 'inv number', 'inv no', 'inv#'],
    payer: ['payer', 'patient', 'client', 'customer', 'insurer', 'insurance', 'name'],
    date: ['date', 'invoice date', 'transaction date', 'posted date'],
    amount: ['amount', 'amt', 'total', 'invoice amount', 'balance due'],
    description: ['description', 'memo', 'narrative', 'details', 'reference', 'transaction'],
  };

  function normalizeHeader(h) {
    return String(h || '').toLowerCase().trim();
  }

  function detectColumn(headers, field) {
    var hints = HEADER_HINTS[field] || [];
    var normalized = headers.map(normalizeHeader);
    for (var h = 0; h < hints.length; h++) {
      var idx = normalized.indexOf(hints[h]);
      if (idx !== -1) return idx;
    }
    for (var h2 = 0; h2 < hints.length; h2++) {
      for (var i = 0; i < normalized.length; i++) {
        if (normalized[i].indexOf(hints[h2]) !== -1) return i;
      }
    }
    return -1;
  }

  function detectInvoiceColumns(headers) {
    return {
      invoiceNumber: detectColumn(headers, 'invoiceNumber'),
      payer: detectColumn(headers, 'payer'),
      date: detectColumn(headers, 'date'),
      amount: detectColumn(headers, 'amount'),
    };
  }

  function detectBankColumns(headers) {
    return {
      date: detectColumn(headers, 'date'),
      description: detectColumn(headers, 'description'),
      amount: detectColumn(headers, 'amount'),
    };
  }

  // ---- Number format detection: US "1,240.00" vs EU "1.240,00" ----
  function detectNumberFormat(sampleValues) {
    var usLike = 0;
    var euLike = 0;
    sampleValues.forEach(function (raw) {
      var s = String(raw || '').trim();
      if (!s) return;
      if (/^-?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) { usLike++; return; }
      if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) { euLike++; return; }
      if (/^-?\d+\.\d{1,2}$/.test(s)) { usLike++; return; }
      if (/^-?\d+,\d{1,2}$/.test(s)) { euLike++; return; }
    });
    if (usLike > 0 && euLike === 0) return 'US';
    if (euLike > 0 && usLike === 0) return 'EU';
    if (usLike === 0 && euLike === 0) return 'ambiguous';
    return 'ambiguous';
  }

  function parseAmount(raw, format) {
    var s = String(raw || '').trim();
    if (!s) return NaN;
    var negative = /^\(.*\)$/.test(s);
    s = s.replace(/[()]/g, '').trim();
    if (format === 'EU') {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
    var n = parseFloat(s);
    if (isNaN(n)) return NaN;
    return negative ? -Math.abs(n) : n;
  }

  // ---- Date format detection: MM/DD/YYYY vs DD/MM/YYYY ----
  function splitDateParts(raw) {
    var m = String(raw || '').trim().match(/^(\d{1,4})[\/\-.](\d{1,2})[\/\-.](\d{1,4})$/);
    if (!m) return null;
    return [m[1], m[2], m[3]];
  }

  function detectDateFormat(sampleValues) {
    var sawDayOver12InFirst = false;
    var sawDayOver12InSecond = false;
    var sawIso = false;
    sampleValues.forEach(function (raw) {
      var s = String(raw || '').trim();
      if (!s) return;
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { sawIso = true; return; }
      var parts = splitDateParts(s);
      if (!parts) return;
      var a = parseInt(parts[0], 10);
      var b = parseInt(parts[1], 10);
      if (a > 12 && a <= 31) sawDayOver12InFirst = true;
      if (b > 12 && b <= 31) sawDayOver12InSecond = true;
    });
    if (sawIso) return 'ISO';
    if (sawDayOver12InFirst && !sawDayOver12InSecond) return 'DMY';
    if (sawDayOver12InSecond && !sawDayOver12InFirst) return 'MDY';
    return 'ambiguous';
  }

  function parseDate(raw, format) {
    var s = String(raw || '').trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var parts = splitDateParts(s);
    if (!parts) return null;
    var month, day, year;
    if (format === 'DMY') {
      day = parts[0]; month = parts[1]; year = parts[2];
    } else {
      month = parts[0]; day = parts[1]; year = parts[2];
    }
    if (year.length === 2) year = (parseInt(year, 10) < 70 ? '20' : '19') + year;
    var mm = parseInt(month, 10);
    var dd = parseInt(day, 10);
    var yyyy = parseInt(year, 10);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    var iso = String(yyyy).padStart(4, '0') + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    // Reject dates that don't round-trip (e.g. 02/30).
    var d = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (d.getUTCFullYear() !== yyyy || d.getUTCMonth() !== mm - 1 || d.getUTCDate() !== dd) return null;
    return iso;
  }

  // ---- Row validation + building typed records, collecting per-row errors ----
  function buildInvoices(rows, mapping, numberFormat, dateFormat) {
    var valid = [];
    var errors = [];
    rows.forEach(function (row, idx) {
      var rowNum = idx + 2; // +1 for 0-index, +1 for header row
      var invoiceNumber = (row[mapping.invoiceNumber] || '').trim();
      var payer = (row[mapping.payer] || '').trim();
      var dateRaw = row[mapping.date];
      var amountRaw = row[mapping.amount];
      var date = parseDate(dateRaw, dateFormat);
      var amount = parseAmount(amountRaw, numberFormat);

      var rowErrors = [];
      if (!invoiceNumber) rowErrors.push('missing invoice number');
      if (!payer) rowErrors.push('missing payer');
      if (!date) rowErrors.push('unreadable date "' + dateRaw + '"');
      if (isNaN(amount)) rowErrors.push('unreadable amount "' + amountRaw + '"');

      if (rowErrors.length) {
        errors.push({ row: rowNum, reason: rowErrors.join('; ') });
      } else {
        valid.push({ invoiceNumber: invoiceNumber, payer: payer, date: date, amount: amount });
      }
    });
    return { valid: valid, errors: errors };
  }

  function buildBankLines(rows, mapping, numberFormat, dateFormat) {
    var valid = [];
    var errors = [];
    rows.forEach(function (row, idx) {
      var rowNum = idx + 2;
      var description = (row[mapping.description] || '').trim();
      var dateRaw = row[mapping.date];
      var amountRaw = row[mapping.amount];
      var date = parseDate(dateRaw, dateFormat);
      var amount = parseAmount(amountRaw, numberFormat);

      var rowErrors = [];
      if (!date) rowErrors.push('unreadable date "' + dateRaw + '"');
      if (isNaN(amount)) rowErrors.push('unreadable amount "' + amountRaw + '"');

      if (rowErrors.length) {
        errors.push({ row: rowNum, reason: rowErrors.join('; ') });
      } else {
        valid.push({ id: 'row-' + rowNum, date: date, description: description, amount: amount });
      }
    });
    return { valid: valid, errors: errors };
  }

  return {
    parseCsvRows: parseCsvRows,
    detectInvoiceColumns: detectInvoiceColumns,
    detectBankColumns: detectBankColumns,
    detectNumberFormat: detectNumberFormat,
    detectDateFormat: detectDateFormat,
    parseAmount: parseAmount,
    parseDate: parseDate,
    buildInvoices: buildInvoices,
    buildBankLines: buildBankLines,
  };
});
