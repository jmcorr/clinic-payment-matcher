(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicState = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var Matcher = (typeof module !== 'undefined' && module.exports) ? require('./matching.js') : self.ClinicMatcher;

  function cloneResult(result) {
    var invoicesCopy = result.invoices.map(function (inv) {
      return Object.assign({}, inv, { payments: inv.payments.map(function (p) { return Object.assign({}, p); }) });
    });
    var suggestionsCopy = result.suggestions.map(function (s) {
      return Object.assign({}, s, { invoiceNumbers: s.invoiceNumbers.slice(), candidates: s.candidates.slice() });
    });
    var ignoredCopy = result.ignored.map(function (i) { return Object.assign({}, i); });
    var invoiceState = new Map();
    invoicesCopy.forEach(function (inv) { invoiceState.set(inv.invoiceNumber, inv); });
    return { invoices: invoicesCopy, suggestions: suggestionsCopy, ignored: ignoredCopy, invoiceState: invoiceState };
  }

  function createApp(invoices, bankLines, options) {
    return {
      invoices: invoices,
      bankLines: bankLines,
      options: options || {},
      result: Matcher.runMatching(invoices, bankLines, options),
      undoStack: [],
    };
  }

  function pushUndo(app) {
    app.undoStack.push(cloneResult(app.result));
    if (app.undoStack.length > 20) app.undoStack.shift();
  }

  function accept(app, suggestionId, chosenInvoiceNumbers) {
    pushUndo(app);
    Matcher.acceptSuggestion(app.result, suggestionId, chosenInvoiceNumbers);
    return app;
  }

  function reject(app, suggestionId) {
    pushUndo(app);
    Matcher.rejectSuggestion(app.result, suggestionId);
    return app;
  }

  function manualMatch(app, suggestionId, invoiceNumbers) {
    pushUndo(app);
    Matcher.acceptSuggestion(app.result, suggestionId, invoiceNumbers);
    return app;
  }

  function undo(app) {
    if (app.undoStack.length === 0) return false;
    app.result = app.undoStack.pop();
    return true;
  }

  function reset(app) {
    app.undoStack = [];
    app.result = Matcher.runMatching(app.invoices, app.bankLines, app.options);
    return app;
  }

  return {
    createApp: createApp,
    accept: accept,
    reject: reject,
    manualMatch: manualMatch,
    undo: undo,
    reset: reset,
  };
});
