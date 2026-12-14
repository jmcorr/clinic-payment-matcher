# Clinic Payment Matcher

A browser-only tool that matches a clinic's bank deposits to its invoices
automatically: upload (or try the sample) invoice list and bank statement,
and every deposit gets matched, flagged for review, or marked unmatched,
with a plain-language reason and a dashboard of what's outstanding.

**Everything runs client-side.** No backend, no database, no login, and
nothing is uploaded, transmitted, or saved between visits.

## Try it

Open `index.html` through any static file server (it uses `fetch` for the
sample CSVs, so it won't work opened directly as a `file://` URL). Locally:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000`. On Netlify, this repo deploys as-is
(see `netlify.toml`) with no build step.

## Running the tests

All matching-engine, dashboard, export, and parsing logic is covered by
plain Node tests (no npm install needed):

```bash
for f in tests/*.test.js; do node "$f"; done
```

## Project layout

- `index.html`, `css/styles.css` — the app shell and styling.
- `js/matching.js` — the matching engine (pure logic, loads in Node or the browser).
- `js/parsing.js` — CSV parsing, column-mapping detection, number/date format detection.
- `js/dashboard.js` — dashboard metrics (totals, aging buckets, time saved).
- `js/export.js` — reconciled CSV export.
- `js/state.js` — undo/reset wrapper around the matching engine for the review UI.
- `js/sample-data.js`, `js/app.js` — sample-data loading and UI wiring.
- `data/` — bundled fictional sample invoices and bank statement.
- `tests/` — automated tests for every module above.
