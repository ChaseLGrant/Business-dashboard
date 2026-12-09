# Acceptance test report

Run: `npm test` (vitest, 26 tests, all passing) + `npm run typecheck` + `npm run build` + every page rendered in Chromium (desktop and 390 px phone) with no console errors, and a browser-driven CSV import run twice into the LIVE data set (second run: 0 new, 1 unchanged, duplicate file detected).

| Case | What is verified | Test | Result |
|---|---|---|---|
| 1 | Instant Form lead with no website session → paid campaign → attended call → payment; missing attendance stays **unknown** | `acceptance › 1.*`, `import › imports Instant Form leads…` | Pass |
| 2 | $6,000 agreement + $3,000 deposit: 1 new customer, $6,000 signed, $3,000 collected; second $3,000 conditional, becomes due at commitment; collecting it raises cash, customers stay 1; partial refund reduces net cash once (also with a lost dispute recorded) | `acceptance › 2.*` | Pass |
| 3 | Trial → $20/mo → one renewal: $40 cash, $20 MRR, 1 member, trial adds $0. $79 six-month: auto ≈ $13.17 MRR; fixed $0 MRR with access to expiry; unknown flagged and excluded from confirmed MRR. Three auto $79 = **exactly $39.50** MRR. Plus $20 + $3,000 deposit = $3,020 cash, 1 distinct customer, 2 offers, $20 MRR. Plan change: no double count | `acceptance › 3.*` | Pass |
| 4 | Returning email visitor first acquired via Instagram: one credit under the selected model; unmatched sale in Unknown; channels sum to total cash | `acceptance › 4.*` | Pass |
| 5 | Same export imported twice, Stripe payment imported twice, webhook replayed, call rescheduled → totals unchanged; offline payment later seen in Stripe counted once; reconciliation of a date range against original exports lists missing/extra/changed rows with explanations; RLS keeps businesses apart | `import › *` | Pass |
| 6 | Campaign A $300 / 100 leads / 3 QAC → $3.00 per lead, $100 per QAC; Campaign B $300 / 40 leads / 8 QAC → $7.50, $37.50; spend never multiplied by lead joins. Meta page shows both cost per lead and cost per qualified attended call side by side with attributed net cash ROAS once cohorts mature | `acceptance › 6.*` | Pass |

## Not yet verified (needs your accounts)
- No API connector has been run against a real service — no credentials were provided. They show *Awaiting setup* and are never shown as live.
- Reconciliation against **your** original exports: available on **Data → Reconcile** once you import real data.
