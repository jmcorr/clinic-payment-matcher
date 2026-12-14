(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicMatcher = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_FEE_TOLERANCE = 0.02;
  var AUTO_MATCH_THRESHOLD = 90;
  var BATCH_MAX_INVOICES = 12;
  var BATCH_MAX_DAYS = 90;

  function toCents(amount) {
    return Math.round(amount * 100);
  }

  function parseLocalDate(dateStr) {
    if (dateStr instanceof Date) return dateStr;
    var parts = String(dateStr).split('-');
    return new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  }

  function daysBetween(laterDate, earlierDate) {
    var MS_PER_DAY = 86400000;
    return Math.round((parseLocalDate(laterDate).getTime() - parseLocalDate(earlierDate).getTime()) / MS_PER_DAY);
  }

  function containsCI(haystack, needle) {
    if (!needle) return false;
    return String(haystack).toUpperCase().indexOf(String(needle).toUpperCase()) !== -1;
  }

  function dateProximityScore(depositDate, invoiceDate) {
    var days = daysBetween(depositDate, invoiceDate);
    if (days < 0) return 0;
    if (days <= 30) return 10;
    if (days <= 90) return 7;
    if (days <= 180) return 4;
    return 0;
  }

  // Confidence = amount signal + identifier signal + date proximity signal.
  function scoreMatch(params) {
    var amountExact = params.amountExact;
    var identifier = params.identifier; // 'number' | 'payer' | null
    var depositDate = params.depositDate;
    var referenceInvoiceDate = params.referenceInvoiceDate;

    var amountScore = amountExact ? 55 : 0;
    var idScore = identifier === 'number' ? 35 : identifier === 'payer' ? 25 : 0;
    var dateScore = referenceInvoiceDate ? dateProximityScore(depositDate, referenceInvoiceDate) : 0;
    return amountScore + idScore + dateScore;
  }

  function openInvoices(invoiceState) {
    var list = [];
    invoiceState.forEach(function (inv) {
      if (inv.balance > 0) list.push(inv);
    });
    return list;
  }

  function identifierFor(description, invoice) {
    if (containsCI(description, invoice.invoiceNumber)) return 'number';
    if (containsCI(description, invoice.payer)) return 'payer';
    return null;
  }

  // Enumerate all nonempty subsets of `pool` whose balances sum to targetCents exactly.
  function findSubsetsSummingTo(pool, targetCents) {
    var n = pool.length;
    var matches = [];
    for (var mask = 1; mask < (1 << n); mask++) {
      var sum = 0;
      for (var i = 0; i < n; i++) {
        if (mask & (1 << i)) sum += toCents(pool[i].balance);
      }
      if (sum === targetCents) {
        var subset = [];
        for (var j = 0; j < n; j++) {
          if (mask & (1 << j)) subset.push(pool[j]);
        }
        matches.push(subset);
      }
    }
    return matches;
  }

  function matchOneDeposit(line, invoiceState, feeTolerance) {
    var open = openInvoices(invoiceState);
    var targetCents = toCents(line.amount);

    // Rule a: exact amount + identifier (invoice number or payer name) in description.
    var exactCandidates = open.filter(function (inv) {
      return toCents(inv.balance) === targetCents && identifierFor(line.description, inv) !== null;
    });
    if (exactCandidates.length === 1) {
      var inv = exactCandidates[0];
      var id = identifierFor(line.description, inv);
      return {
        rule: 'a',
        ambiguous: false,
        invoiceNumbers: [inv.invoiceNumber],
        confidence: scoreMatch({ amountExact: true, identifier: id, depositDate: line.date, referenceInvoiceDate: inv.date }),
        reason: 'Amount and ' + (id === 'number' ? 'invoice number' : 'payer name') + ' match.',
        candidates: [inv.invoiceNumber],
      };
    }
    if (exactCandidates.length > 1) {
      return {
        rule: 'a',
        ambiguous: true,
        invoiceNumbers: [],
        confidence: 0,
        reason: 'Amount and identifier match more than one open invoice.',
        candidates: exactCandidates.map(function (i) { return i.invoiceNumber; }),
      };
    }

    // Rule b: amount matches exactly one open invoice dated on/before the deposit (no identifier required).
    var amountOnly = open.filter(function (i) {
      return toCents(i.balance) === targetCents && parseLocalDate(i.date) <= parseLocalDate(line.date);
    });
    if (amountOnly.length === 1) {
      var inv2 = amountOnly[0];
      return {
        rule: 'b',
        ambiguous: false,
        invoiceNumbers: [inv2.invoiceNumber],
        confidence: scoreMatch({ amountExact: true, identifier: null, depositDate: line.date, referenceInvoiceDate: inv2.date }),
        reason: 'Amount matches exactly one open invoice; no invoice number or payer name found in the description.',
        candidates: [inv2.invoiceNumber],
      };
    }
    if (amountOnly.length > 1) {
      return {
        rule: 'b',
        ambiguous: true,
        invoiceNumbers: [],
        confidence: 0,
        reason: 'Amount matches ' + amountOnly.length + ' open invoices; cannot tell which one without more information.',
        candidates: amountOnly.map(function (i) { return i.invoiceNumber; }),
      };
    }

    // Rule c: batch - sum of several open invoices from the same payer (named in description).
    var batchPool = open.filter(function (i) {
      if (!containsCI(line.description, i.payer)) return false;
      var days = daysBetween(line.date, i.date);
      return days >= 0 && days <= BATCH_MAX_DAYS;
    });
    batchPool.sort(function (a, b) { return daysBetween(line.date, a.date) - daysBetween(line.date, b.date); });
    batchPool = batchPool.slice(0, BATCH_MAX_INVOICES);
    if (batchPool.length >= 2) {
      var subsets = findSubsetsSummingTo(batchPool, targetCents).filter(function (s) { return s.length >= 2; });
      if (subsets.length === 1) {
        var subset = subsets[0];
        var closest = subset.reduce(function (a, b) {
          return daysBetween(line.date, a.date) <= daysBetween(line.date, b.date) ? a : b;
        });
        return {
          rule: 'c',
          ambiguous: false,
          invoiceNumbers: subset.map(function (i) { return i.invoiceNumber; }),
          confidence: scoreMatch({ amountExact: true, identifier: 'payer', depositDate: line.date, referenceInvoiceDate: closest.date }),
          reason: 'Amount equals the sum of ' + subset.length + ' open invoices for this payer.',
          candidates: subset.map(function (i) { return i.invoiceNumber; }),
        };
      }
      if (subsets.length > 1) {
        return {
          rule: 'c',
          ambiguous: true,
          invoiceNumbers: [],
          confidence: 0,
          reason: 'More than one combination of this payer’s invoices sums to the deposit amount.',
          candidates: batchPool.map(function (i) { return i.invoiceNumber; }),
        };
      }
    }

    // Rule d/e: description names an open invoice, but the amount is lower than its balance.
    var named = open.filter(function (i) {
      return containsCI(line.description, i.invoiceNumber) && targetCents < toCents(i.balance);
    });
    if (named.length === 1) {
      var inv3 = named[0];
      var shortfall = (inv3.balance - line.amount) / inv3.balance;
      var isFee = shortfall <= feeTolerance;
      return {
        rule: isFee ? 'e' : 'd',
        ambiguous: false,
        invoiceNumbers: [inv3.invoiceNumber],
        confidence: scoreMatch({ amountExact: false, identifier: 'number', depositDate: line.date, referenceInvoiceDate: inv3.date }),
        reason: isFee
          ? 'Possible bank fee: amount is short of invoice ' + inv3.invoiceNumber + ' by ' + (shortfall * 100).toFixed(1) + '%, within the fee tolerance.'
          : 'Partial payment: invoice ' + inv3.invoiceNumber + ' is named in the description but the amount is lower.',
        candidates: [inv3.invoiceNumber],
      };
    }
    if (named.length > 1) {
      return {
        rule: 'd',
        ambiguous: true,
        invoiceNumbers: [],
        confidence: 0,
        reason: 'The description names more than one open invoice with a lower amount.',
        candidates: named.map(function (i) { return i.invoiceNumber; }),
      };
    }

    // Rule f: nothing fits.
    return {
      rule: 'f',
      ambiguous: false,
      invoiceNumbers: [],
      confidence: 0,
      reason: 'No open invoice matches this deposit by amount, invoice number or payer name.',
      candidates: [],
    };
  }

  function applyMatchToInvoices(invoiceState, invoiceNumbers, depositAmountCents, paymentMeta) {
    paymentMeta = paymentMeta || {};
    function recordPayment(inv, amount) {
      inv.payments.push({
        date: paymentMeta.date || null,
        description: paymentMeta.description || '',
        amount: amount,
        reason: paymentMeta.reason || '',
      });
    }
    if (invoiceNumbers.length === 1) {
      var inv = invoiceState.get(invoiceNumbers[0]);
      var paidCents = Math.min(toCents(inv.balance), depositAmountCents);
      inv.amountPaid += paidCents / 100;
      inv.balance = Math.round((inv.balance - paidCents / 100) * 100) / 100;
      inv.status = inv.balance <= 0 ? 'Paid' : 'Partially paid';
      recordPayment(inv, paidCents / 100);
    } else {
      invoiceNumbers.forEach(function (num) {
        var inv = invoiceState.get(num);
        var amount = inv.balance;
        inv.amountPaid += amount;
        inv.balance = 0;
        inv.status = 'Paid';
        recordPayment(inv, amount);
      });
    }
  }

  function buildInvoiceState(invoices) {
    var map = new Map();
    invoices.forEach(function (inv) {
      map.set(inv.invoiceNumber, {
        invoiceNumber: inv.invoiceNumber,
        payer: inv.payer,
        date: inv.date,
        amount: inv.amount,
        amountPaid: 0,
        balance: inv.amount,
        status: 'Open',
        payments: [],
      });
    });
    return map;
  }

  function runMatching(invoices, bankLines, options) {
    options = options || {};
    var feeTolerance = options.feeTolerance != null ? options.feeTolerance : DEFAULT_FEE_TOLERANCE;
    var invoiceState = buildInvoiceState(invoices);

    var ignored = [];
    var incoming = [];
    bankLines.forEach(function (line) {
      if (line.amount <= 0) {
        ignored.push({ id: line.id, date: line.date, description: line.description, amount: line.amount, status: 'Ignored' });
      } else {
        incoming.push(line);
      }
    });

    var sortedIncoming = incoming.slice().sort(function (a, b) {
      return parseLocalDate(a.date) - parseLocalDate(b.date);
    });

    var suggestions = [];
    sortedIncoming.forEach(function (line) {
      var match = matchOneDeposit(line, invoiceState, feeTolerance);
      var state = match.ambiguous
        ? 'review'
        : match.confidence >= AUTO_MATCH_THRESHOLD && match.invoiceNumbers.length > 0
        ? 'auto'
        : match.rule === 'f'
        ? 'unmatched'
        : 'review';

      if (state === 'auto') {
        applyMatchToInvoices(invoiceState, match.invoiceNumbers, toCents(line.amount), {
          date: line.date,
          description: line.description,
          reason: match.reason,
        });
      }

      suggestions.push({
        id: 'dep-' + line.id,
        bankLineId: line.id,
        date: line.date,
        description: line.description,
        amount: line.amount,
        rule: match.rule,
        ambiguous: match.ambiguous,
        invoiceNumbers: match.invoiceNumbers,
        candidates: match.candidates,
        confidence: match.confidence,
        reason: match.reason,
        state: state,
      });
    });

    return {
      invoices: Array.from(invoiceState.values()),
      suggestions: suggestions,
      ignored: ignored,
      invoiceState: invoiceState,
    };
  }

  function acceptSuggestion(result, suggestionId, chosenInvoiceNumbers) {
    var suggestion = result.suggestions.find(function (s) { return s.id === suggestionId; });
    if (!suggestion) throw new Error('Suggestion not found: ' + suggestionId);
    var numbers = chosenInvoiceNumbers && chosenInvoiceNumbers.length ? chosenInvoiceNumbers : suggestion.invoiceNumbers;
    if (!numbers.length) throw new Error('No invoices chosen to accept for suggestion: ' + suggestionId);
    applyMatchToInvoices(result.invoiceState, numbers, toCents(suggestion.amount), {
      date: suggestion.date,
      description: suggestion.description,
      reason: suggestion.reason,
    });
    suggestion.invoiceNumbers = numbers;
    suggestion.ambiguous = false;
    suggestion.state = 'matched';
    result.invoices = Array.from(result.invoiceState.values());
    return result;
  }

  function rejectSuggestion(result, suggestionId) {
    var suggestion = result.suggestions.find(function (s) { return s.id === suggestionId; });
    if (!suggestion) throw new Error('Suggestion not found: ' + suggestionId);
    suggestion.state = 'unmatched';
    suggestion.invoiceNumbers = [];
    return result;
  }

  return {
    DEFAULT_FEE_TOLERANCE: DEFAULT_FEE_TOLERANCE,
    AUTO_MATCH_THRESHOLD: AUTO_MATCH_THRESHOLD,
    BATCH_MAX_INVOICES: BATCH_MAX_INVOICES,
    BATCH_MAX_DAYS: BATCH_MAX_DAYS,
    toCents: toCents,
    daysBetween: daysBetween,
    scoreMatch: scoreMatch,
    runMatching: runMatching,
    acceptSuggestion: acceptSuggestion,
    rejectSuggestion: rejectSuggestion,
    applyMatchToInvoices: applyMatchToInvoices,
  };
});
