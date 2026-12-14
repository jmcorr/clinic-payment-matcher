(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ClinicDashboard = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var Matcher = (typeof module !== 'undefined' && module.exports) ? require('./matching.js') : self.ClinicMatcher;

  var AGING_BUCKETS = [
    { label: '0-30 days', min: 0, max: 30 },
    { label: '31-60 days', min: 31, max: 60 },
    { label: '61-90 days', min: 61, max: 90 },
    { label: '90+ days', min: 91, max: Infinity },
  ];

  var DEFAULT_MINUTES_PER_LINE = 3;

  // Anchor date for aging: the last (most recent) date in the bank statement, per spec,
  // so the demo's "overdue" picture doesn't silently drift as real-world time passes.
  function anchorDate(bankLines) {
    if (!bankLines.length) return null;
    return bankLines.reduce(function (latest, line) {
      return line.date > latest ? line.date : latest;
    }, bankLines[0].date);
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function summary(invoices) {
    var totalInvoiced = 0;
    var totalCollected = 0;
    var totalOutstanding = 0;
    invoices.forEach(function (inv) {
      totalInvoiced += inv.amount;
      totalCollected += inv.amountPaid;
      totalOutstanding += inv.balance;
    });
    return {
      totalInvoiced: round2(totalInvoiced),
      totalCollected: round2(totalCollected),
      totalOutstanding: round2(totalOutstanding),
    };
  }

  function outstandingByPayer(invoices) {
    var byPayer = new Map();
    invoices.forEach(function (inv) {
      if (inv.balance <= 0) return;
      byPayer.set(inv.payer, round2((byPayer.get(inv.payer) || 0) + inv.balance));
    });
    return Array.from(byPayer.entries())
      .map(function (entry) { return { payer: entry[0], outstanding: entry[1] }; })
      .sort(function (a, b) { return b.outstanding - a.outstanding; });
  }

  function agingBuckets(invoices, anchor) {
    var buckets = AGING_BUCKETS.map(function (b) { return { label: b.label, min: b.min, max: b.max, count: 0, total: 0 }; });
    if (!anchor) return buckets;
    invoices.forEach(function (inv) {
      if (inv.balance <= 0) return;
      var age = Matcher.daysBetween(anchor, inv.date);
      var bucket = buckets.find(function (b) { return age >= b.min && age <= b.max; });
      if (bucket) {
        bucket.count += 1;
        bucket.total = round2(bucket.total + inv.balance);
      }
    });
    return buckets;
  }

  // Time-saved is a labeled assumption, not a measured fact: minutesPerLine x number of bank lines
  // the clinic would otherwise have reconciled by hand (every incoming/outgoing line, ignored ones included).
  function timeSavedMinutes(bankLineCount, minutesPerLine) {
    var minutes = bankLineCount * (minutesPerLine != null ? minutesPerLine : DEFAULT_MINUTES_PER_LINE);
    return round2(minutes);
  }

  function computeDashboard(invoices, bankLines, options) {
    options = options || {};
    var anchor = anchorDate(bankLines);
    var minutesPerLine = options.minutesPerLine != null ? options.minutesPerLine : DEFAULT_MINUTES_PER_LINE;
    return {
      anchorDate: anchor,
      summary: summary(invoices),
      outstandingByPayer: outstandingByPayer(invoices),
      agingBuckets: agingBuckets(invoices, anchor),
      timeSaved: {
        minutesPerLine: minutesPerLine,
        bankLineCount: bankLines.length,
        totalMinutes: timeSavedMinutes(bankLines.length, minutesPerLine),
      },
    };
  }

  return {
    DEFAULT_MINUTES_PER_LINE: DEFAULT_MINUTES_PER_LINE,
    AGING_BUCKETS: AGING_BUCKETS,
    anchorDate: anchorDate,
    summary: summary,
    outstandingByPayer: outstandingByPayer,
    agingBuckets: agingBuckets,
    timeSavedMinutes: timeSavedMinutes,
    computeDashboard: computeDashboard,
  };
});
