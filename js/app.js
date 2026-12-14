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
  var undoBtn = document.getElementById('undo-btn');
  var resetBtn = document.getElementById('reset-btn');
  var toast = document.getElementById('toast');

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

  function tableShell(rows, emptyMessage) {
    if (!rows.length) {
      return '<div class="empty-state">' + emptyMessage + '</div>';
    }
    return (
      '<table><thead><tr>' +
      '<th>Date</th><th>Description</th><th>Amount</th><th>Invoice(s)</th><th>Confidence</th><th>Reason</th><th>Actions</th>' +
      '</tr></thead><tbody>' + rows.join('') + '</tbody></table>'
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
})();
