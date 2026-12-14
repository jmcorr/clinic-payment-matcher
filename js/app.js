(function () {
  'use strict';

  var currencyFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  function money(n) { return currencyFmt.format(n); }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var app = null; // ClinicState app object, set once sample data loads

  var loadBtn = document.getElementById('load-sample-btn');
  var loadStatus = document.getElementById('load-status');
  var reviewCard = document.getElementById('review-card');
  var dashboardCard = document.getElementById('dashboard-card');
  var undoBtn = document.getElementById('undo-btn');
  var resetBtn = document.getElementById('reset-btn');
  var exportBtn = document.getElementById('export-btn');
  var toast = document.getElementById('toast');
  var minutesPerLine = ClinicDashboard.DEFAULT_MINUTES_PER_LINE;

  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(function () { toast.classList.remove('show'); }, 1800);
  }

  function fetchText(url) {
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error('Failed to load ' + url + ' (' + res.status + ')');
      return res.text();
    });
  }

  loadBtn.addEventListener('click', function () {
    loadBtn.disabled = true;
    loadStatus.textContent = 'Loading sample data…';
    Promise.all([
      fetchText('data/sample_invoices.csv'),
      fetchText('data/sample_bank_statement.csv'),
    ]).then(function (texts) {
      var invoices = ClinicSampleData.parseInvoicesCsv(texts[0]);
      var bankLines = ClinicSampleData.parseBankStatementCsv(texts[1]);
      app = ClinicState.createApp(invoices, bankLines);
      window.__clinicApp = app; // for manual inspection / future phases
      loadStatus.textContent = invoices.length + ' invoices and ' + bankLines.length + ' bank lines loaded.';
      reviewCard.style.display = '';
      dashboardCard.style.display = '';
      render();
    }).catch(function (err) {
      loadStatus.textContent = 'Error: ' + err.message;
    }).finally(function () {
      loadBtn.disabled = false;
    });
  });

  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
      document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
      btn.classList.add('active');
      document.getElementById('panel-' + btn.dataset.tab).classList.add('active');
    });
  });

  undoBtn.addEventListener('click', function () {
    if (!app) return;
    if (ClinicState.undo(app)) {
      showToast('Last action undone.');
      render();
    }
  });

  resetBtn.addEventListener('click', function () {
    if (!app) return;
    if (!confirm('Reset all matching decisions back to the original automatic result?')) return;
    ClinicState.reset(app);
    showToast('Reset to the original matching result.');
    render();
  });

  function ruleLabel(rule) {
    return { a: 'Exact match', b: 'Amount-only match', c: 'Batch match', d: 'Partial payment', e: 'Possible bank fee', f: 'Unmatched' }[rule] || rule;
  }

  function openInvoiceOptions() {
    return app.result.invoices.filter(function (inv) { return inv.balance > 0; });
  }

  function suggestionRowHtml(s, options) {
    options = options || {};
    var invoiceList = s.invoiceNumbers.length ? s.invoiceNumbers.join(', ') : '—';
    var actionsHtml = '';
    if (options.showAcceptReject) {
      actionsHtml += '<button class="btn btn-small btn-success" data-action="accept" data-id="' + s.id + '">Accept</button>';
      actionsHtml += '<button class="btn btn-small btn-danger" data-action="reject" data-id="' + s.id + '">Reject</button>';
    }
    if (options.showManual) {
      actionsHtml += '<button class="btn btn-small" data-action="manual" data-id="' + s.id + '">Match manually</button>';
    }
    return (
      '<tr data-row-for="' + s.id + '">' +
      '<td data-label="Date">' + escapeHtml(s.date) + '</td>' +
      '<td data-label="Description">' + escapeHtml(s.description) + '</td>' +
      '<td data-label="Amount">' + money(s.amount) + '</td>' +
      '<td data-label="Invoice(s)">' + escapeHtml(invoiceList) + '</td>' +
      '<td data-label="Confidence" class="confidence">' + s.confidence + (s.ambiguous ? ' (ambiguous)' : '') + '</td>' +
      '<td data-label="Reason" class="reason">' + escapeHtml(s.reason) + ' <span class="badge badge-review" style="margin-left:4px;">' + ruleLabel(s.rule) + '</span></td>' +
      '<td data-label="Actions"><div class="row-actions">' + actionsHtml + '</div></td>' +
      '</tr>' +
      '<tr class="manual-row" id="manual-for-' + s.id + '" style="display:none;"><td colspan="7"></td></tr>'
    );
  }

  var SUGGESTION_HEADERS = ['Date', 'Description', 'Amount', 'Invoice(s)', 'Confidence', 'Reason', 'Actions'];

  function tableShell(rows, emptyMessage, headers) {
    if (!rows.length) {
      return '<div class="empty-state">' + emptyMessage + '</div>';
    }
    var headerCells = (headers || SUGGESTION_HEADERS).map(function (h) { return '<th>' + h + '</th>'; }).join('');
    return (
      '<table><thead><tr>' + headerCells + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>'
    );
  }

  function render() {
    if (!app) return;
    var suggestions = app.result.suggestions;
    var matched = suggestions.filter(function (s) { return s.state === 'auto' || s.state === 'matched'; });
    var review = suggestions.filter(function (s) { return s.state === 'review'; });
    var unmatched = suggestions.filter(function (s) { return s.state === 'unmatched'; });

    document.getElementById('count-matched').textContent = matched.length;
    document.getElementById('count-review').textContent = review.length;
    document.getElementById('count-unmatched').textContent = unmatched.length;

    document.getElementById('panel-matched').innerHTML = tableShell(
      matched.map(function (s) { return suggestionRowHtml(s, {}); }),
      'No deposits matched yet.'
    );
    document.getElementById('panel-review').innerHTML = tableShell(
      review.map(function (s) { return suggestionRowHtml(s, { showAcceptReject: !s.ambiguous, showManual: true }); }),
      'Nothing needs review right now.'
    );
    document.getElementById('panel-unmatched').innerHTML = tableShell(
      unmatched.map(function (s) { return suggestionRowHtml(s, { showManual: true }); }),
      'Every deposit has been matched or is in review.'
    );

    undoBtn.disabled = app.undoStack.length === 0;
    attachRowHandlers();
    renderDashboard();
  }

  function attachRowHandlers() {
    document.querySelectorAll('[data-action="accept"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ClinicState.accept(app, btn.dataset.id);
        showToast('Match accepted.');
        render();
      });
    });
    document.querySelectorAll('[data-action="reject"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ClinicState.reject(app, btn.dataset.id);
        showToast('Suggestion rejected.');
        render();
      });
    });
    document.querySelectorAll('[data-action="manual"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        toggleManualPanel(btn.dataset.id);
      });
    });
  }

  function toggleManualPanel(suggestionId) {
    var row = document.getElementById('manual-for-' + suggestionId);
    var isOpen = row.style.display !== 'none';
    document.querySelectorAll('.manual-row').forEach(function (r) { r.style.display = 'none'; });
    if (isOpen) return;
    var suggestion = app.result.suggestions.find(function (s) { return s.id === suggestionId; });
    row.querySelector('td').innerHTML = manualPanelHtml(suggestion);
    row.style.display = '';
    wireManualPanel(suggestion);
  }

  function manualPanelHtml(suggestion) {
    var invoices = openInvoiceOptions();
    var candidateSet = new Set(suggestion.candidates || []);
    var rows = invoices.map(function (inv) {
      var checked = candidateSet.has(inv.invoiceNumber) ? 'checked' : '';
      return (
        '<label>' +
        '<input type="checkbox" value="' + inv.invoiceNumber + '" data-balance="' + inv.balance + '" ' + checked + ' />' +
        '<span>' + escapeHtml(inv.invoiceNumber) + ' — ' + escapeHtml(inv.payer) + ' — ' + money(inv.balance) + ' open (dated ' + inv.date + ')</span>' +
        '</label>'
      );
    });
    return (
      '<div class="manual-match-panel" data-panel-for="' + suggestion.id + '">' +
      '<h4>Match deposit of ' + money(suggestion.amount) + ' to one or more open invoices</h4>' +
      (invoices.length ? '<div class="invoice-picker">' + rows.join('') + '</div>' : '<p class="reason">No open invoices left to match.</p>') +
      '<div class="running-diff" data-diff></div>' +
      '<button class="btn btn-primary btn-small" data-confirm-manual="' + suggestion.id + '" disabled>Confirm match</button>' +
      '</div>'
    );
  }

  function wireManualPanel(suggestion) {
    var panel = document.querySelector('[data-panel-for="' + suggestion.id + '"]');
    if (!panel) return;
    var checkboxes = panel.querySelectorAll('input[type="checkbox"]');
    var diffEl = panel.querySelector('[data-diff]');
    var confirmBtn = panel.querySelector('[data-confirm-manual]');

    function update() {
      var selected = Array.from(checkboxes).filter(function (c) { return c.checked; });
      var sum = selected.reduce(function (acc, c) { return acc + parseFloat(c.dataset.balance); }, 0);
      var diff = Math.round((suggestion.amount - sum) * 100) / 100;
      if (selected.length === 0) {
        diffEl.textContent = 'Select at least one invoice.';
        diffEl.className = 'running-diff';
        confirmBtn.disabled = true;
      } else if (selected.length === 1 || diff === 0) {
        diffEl.textContent = 'Selected total: ' + money(sum) + ' — difference from deposit: ' + money(diff);
        diffEl.className = 'running-diff ok';
        confirmBtn.disabled = false;
      } else {
        diffEl.textContent = 'Selected total: ' + money(sum) + ' — difference from deposit: ' + money(diff) + '. Multiple invoices must sum exactly to the deposit; pick a single invoice for a partial payment.';
        diffEl.className = 'running-diff off';
        confirmBtn.disabled = true;
      }
    }

    checkboxes.forEach(function (c) { c.addEventListener('change', update); });
    update();

    confirmBtn.addEventListener('click', function () {
      var selected = Array.from(checkboxes).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      ClinicState.manualMatch(app, suggestion.id, selected);
      showToast('Manual match confirmed.');
      render();
    });
  }

  // ---- Dashboard ----

  function renderDashboard() {
    if (!app) return;
    var dash = ClinicDashboard.computeDashboard(app.result.invoices, app.bankLines, { minutesPerLine: minutesPerLine });
    var hours = Math.floor(dash.timeSaved.totalMinutes / 60);
    var mins = Math.round(dash.timeSaved.totalMinutes % 60);

    var payerRows = dash.outstandingByPayer.map(function (p) {
      return '<tr><td data-label="Payer">' + escapeHtml(p.payer) + '</td><td data-label="Outstanding">' + money(p.outstanding) + '</td></tr>';
    });

    var agingRows = dash.agingBuckets.map(function (b) {
      return '<tr><td data-label="Bucket">' + b.label + '</td><td data-label="Invoices">' + b.count + '</td><td data-label="Total">' + money(b.total) + '</td></tr>';
    });

    document.getElementById('dashboard-content').innerHTML =
      '<div class="dashboard-grid">' +
      '<div class="stat-tile"><div class="stat-label">Total invoiced</div><div class="stat-value">' + money(dash.summary.totalInvoiced) + '</div></div>' +
      '<div class="stat-tile"><div class="stat-label">Total collected</div><div class="stat-value">' + money(dash.summary.totalCollected) + '</div></div>' +
      '<div class="stat-tile"><div class="stat-label">Total outstanding</div><div class="stat-value">' + money(dash.summary.totalOutstanding) + '</div></div>' +
      '<div class="stat-tile"><div class="stat-label">Est. time saved</div><div class="stat-value">' + hours + 'h ' + mins + 'm</div>' +
      '<div class="assumption-tag">Assumption: <input type="number" min="0" step="0.5" id="minutes-per-line-input" value="' + minutesPerLine + '" style="width:48px;" /> min/bank line × ' + dash.timeSaved.bankLineCount + ' lines</div>' +
      '</div>' +
      '</div>' +
      '<div class="dashboard-columns">' +
      '<div><h3>Outstanding by payer</h3>' + tableShell(payerRows, 'Nothing outstanding.', ['Payer', 'Outstanding']) + '</div>' +
      '<div><h3>Overdue aging (as of ' + (dash.anchorDate || '—') + ')</h3>' + tableShell(agingRows, 'No bank statement loaded.', ['Bucket', 'Invoices', 'Total']) + '</div>' +
      '</div>';

    var minutesInput = document.getElementById('minutes-per-line-input');
    if (minutesInput) {
      minutesInput.addEventListener('change', function () {
        var v = parseFloat(minutesInput.value);
        minutesPerLine = isNaN(v) || v < 0 ? ClinicDashboard.DEFAULT_MINUTES_PER_LINE : v;
        renderDashboard();
      });
    }
  }

  exportBtn.addEventListener('click', function () {
    if (!app) return;
    var csv = ClinicExport.toCsv(app.result.invoices);
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'clinic-payment-matcher-reconciled.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // ---- CSV upload with column mapping ----

  var INVOICE_FIELDS = [
    { key: 'invoiceNumber', label: 'Invoice Number' },
    { key: 'payer', label: 'Payer' },
    { key: 'date', label: 'Invoice Date' },
    { key: 'amount', label: 'Amount' },
  ];
  var BANK_FIELDS = [
    { key: 'date', label: 'Date' },
    { key: 'description', label: 'Description' },
    { key: 'amount', label: 'Amount' },
  ];

  var upload = { invoices: null, bank: null }; // each holds { headers, dataRows, mapping, numberFormat, dateFormat }

  function readFileRows(file) {
    return file.text().then(function (text) {
      var rows = ClinicParsing.parseCsvRows(text);
      var headers = rows[0] || [];
      var dataRows = rows.slice(1);
      return { headers: headers, dataRows: dataRows };
    });
  }

  function columnOptionsHtml(headers, selectedIndex) {
    var opts = ['<option value="-1">-- select column --</option>'];
    headers.forEach(function (h, i) {
      var sel = i === selectedIndex ? 'selected' : '';
      opts.push('<option value="' + i + '" ' + sel + '>' + escapeHtml(h || ('Column ' + (i + 1))) + '</option>');
    });
    return opts.join('');
  }

  function previewTableHtml(headers, dataRows) {
    var sample = dataRows.slice(0, 5);
    var headHtml = '<tr>' + headers.map(function (h, i) { return '<th>' + escapeHtml(h || ('Column ' + (i + 1))) + '</th>'; }).join('') + '</tr>';
    var bodyHtml = sample.map(function (row) {
      return '<tr>' + headers.map(function (h, i) { return '<td>' + escapeHtml(row[i] || '') + '</td>'; }).join('') + '</tr>';
    }).join('');
    return '<div class="preview-table-wrap"><table><thead>' + headHtml + '</thead><tbody>' + bodyHtml + '</tbody></table></div>';
  }

  function renderMappingBlock(kind) {
    var data = upload[kind];
    var container = document.getElementById(kind + '-mapping');
    if (!data) { container.innerHTML = ''; return; }
    var fields = kind === 'invoices' ? INVOICE_FIELDS : BANK_FIELDS;
    var fieldHtml = fields.map(function (f) {
      return (
        '<div class="mapping-field"><label>' + f.label + '</label>' +
        '<select data-map-field="' + f.key + '" data-map-kind="' + kind + '">' + columnOptionsHtml(data.headers, data.mapping[f.key]) + '</select></div>'
      );
    }).join('');

    var numberNote = data.numberFormat === 'ambiguous' ? ' (couldn’t auto-detect — please confirm)' : ' (auto-detected)';
    var dateNote = data.dateFormat === 'ambiguous' ? ' (couldn’t auto-detect — please confirm)' : ' (auto-detected)';

    container.innerHTML =
      '<div class="mapping-block">' +
      '<h4>' + (kind === 'invoices' ? 'Invoices' : 'Bank statement') + ' — map columns</h4>' +
      '<div class="mapping-fields">' + fieldHtml + '</div>' +
      '<div class="format-controls">' +
      '<label>Number format' + numberNote + '<br/><select data-format-kind="' + kind + '" data-format-type="number">' +
      '<option value="US"' + (data.numberFormat !== 'EU' ? ' selected' : '') + '>US (1,234.56)</option>' +
      '<option value="EU"' + (data.numberFormat === 'EU' ? ' selected' : '') + '>EU (1.234,56)</option>' +
      '</select></label>' +
      '<label>Date format' + dateNote + '<br/><select data-format-kind="' + kind + '" data-format-type="date">' +
      '<option value="MDY"' + (data.dateFormat === 'DMY' ? '' : ' selected') + '>MM/DD/YYYY</option>' +
      '<option value="DMY"' + (data.dateFormat === 'DMY' ? ' selected' : '') + '>DD/MM/YYYY</option>' +
      '</select></label>' +
      '</div>' +
      previewTableHtml(data.headers, data.dataRows) +
      '</div>';

    container.querySelectorAll('select[data-map-field]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        upload[sel.dataset.mapKind].mapping[sel.dataset.mapField] = parseInt(sel.value, 10);
      });
    });
    container.querySelectorAll('select[data-format-kind]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var k = sel.dataset.formatKind;
        if (sel.dataset.formatType === 'number') upload[k].numberFormat = sel.value;
        else upload[k].dateFormat = sel.value;
      });
    });
  }

  function sampleColumnValues(dataRows, colIndex) {
    return dataRows.slice(0, 15).map(function (row) { return row[colIndex]; }).filter(Boolean);
  }

  document.getElementById('invoices-file-input').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    document.getElementById('invoices-file-name').textContent = file.name;
    readFileRows(file).then(function (data) {
      var mapping = ClinicParsing.detectInvoiceColumns(data.headers);
      var numberFormat = ClinicParsing.detectNumberFormat(sampleColumnValues(data.dataRows, mapping.amount));
      var dateFormat = ClinicParsing.detectDateFormat(sampleColumnValues(data.dataRows, mapping.date));
      upload.invoices = {
        headers: data.headers,
        dataRows: data.dataRows,
        mapping: mapping,
        numberFormat: numberFormat === 'ambiguous' ? 'US' : numberFormat,
        dateFormat: dateFormat === 'ambiguous' ? 'MDY' : dateFormat,
      };
      document.getElementById('mapping-section').style.display = '';
      renderMappingBlock('invoices');
    });
  });

  document.getElementById('bank-file-input').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    document.getElementById('bank-file-name').textContent = file.name;
    readFileRows(file).then(function (data) {
      var mapping = ClinicParsing.detectBankColumns(data.headers);
      var numberFormat = ClinicParsing.detectNumberFormat(sampleColumnValues(data.dataRows, mapping.amount));
      var dateFormat = ClinicParsing.detectDateFormat(sampleColumnValues(data.dataRows, mapping.date));
      upload.bank = {
        headers: data.headers,
        dataRows: data.dataRows,
        mapping: mapping,
        numberFormat: numberFormat === 'ambiguous' ? 'US' : numberFormat,
        dateFormat: dateFormat === 'ambiguous' ? 'MDY' : dateFormat,
      };
      document.getElementById('mapping-section').style.display = '';
      renderMappingBlock('bank');
    });
  });

  document.getElementById('import-btn').addEventListener('click', function () {
    var errorsEl = document.getElementById('import-errors');
    if (!upload.invoices || !upload.bank) {
      errorsEl.innerHTML = '<div class="error-list">Please choose both an invoices CSV and a bank statement CSV.</div>';
      return;
    }
    var invResult = ClinicParsing.buildInvoices(upload.invoices.dataRows, upload.invoices.mapping, upload.invoices.numberFormat, upload.invoices.dateFormat);
    var bankResult = ClinicParsing.buildBankLines(upload.bank.dataRows, upload.bank.mapping, upload.bank.numberFormat, upload.bank.dateFormat);

    var allErrors = invResult.errors.map(function (e) { return 'Invoices row ' + e.row + ': ' + e.reason; })
      .concat(bankResult.errors.map(function (e) { return 'Bank statement row ' + e.row + ': ' + e.reason; }));

    if (allErrors.length) {
      errorsEl.innerHTML = '<div class="error-list"><strong>' + allErrors.length + ' row(s) skipped:</strong><br/>' + allErrors.map(escapeHtml).join('<br/>') + '</div>';
    } else {
      errorsEl.innerHTML = '';
    }

    if (!invResult.valid.length || !bankResult.valid.length) {
      errorsEl.innerHTML += '<div class="error-list">Not enough valid rows to import. Check the column mapping and format settings above.</div>';
      return;
    }

    app = ClinicState.createApp(invResult.valid, bankResult.valid);
    window.__clinicApp = app;
    loadStatus.textContent = invResult.valid.length + ' invoices and ' + bankResult.valid.length + ' bank lines imported.';
    reviewCard.style.display = '';
    dashboardCard.style.display = '';
    render();
    showToast('Import complete.');
  });
})();
