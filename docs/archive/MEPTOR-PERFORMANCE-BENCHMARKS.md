# Meptor MIS – performance benchmarks (16 Dec 2026)

Earlier rounds' numbers are in `MEPTOR-PERFORMANCE-OPTIMISATION-REPORT.md` and `MEPTOR-PERFORMANCE-LIBRARIES-REPORT.md`. They aren't repeated here.

## Test conditions

- **Machine:** i7-10750H, 16 GB RAM (5.9 GB free after stopping the 3010/3011 dev servers), NVMe. The dev servers on 3000/3001 (not ours) were still running.
- **Server:** production build (`next build` + `next start`) through `.data/perf-tools/perf-env.mjs`. No `.env*` file is loaded, every remote service is blanked, and the database is the embedded PGlite copy `.data/pglite-perf-demo` (6,000 leads, 30,010 stage events, 750 income entries, 562 payments; **no Business Development rows**).
- **Builds:** `.next-perf-r3` = current HEAD + the feature-hiding changes (before the performance fixes). `.next-perf-r4` = + BD dashboard memo + dashboard preferences memo. `.next-perf-r5` = + `bdRead` for all BD reads (final).
- **Method:** `.data/perf-tools/ab-builds.mjs` starts build A, measures, stops; then B; order A, B, A, B. `measure.mjs` signs in once, warms each page, then makes 7 sequential requests and reports the median. SQL statements and RLS transactions are counted from `MIS_QUERY_LOG=1`.
- **Limit:** PGlite has no network latency, so round-trip savings show up in counts, not local time. Production (Vercel → Supabase) was not measured.

## Results

### Round 1: r3 (before) vs r4 (BD dashboard + dashboard preferences)

| Page | Total ms, A runs | Total ms, B runs | SQL | RLS tx |
|---|---|---|---|---|
| /dashboard | 300, 335 | 318, 303 | 20 → 18 | 8 → 7 |
| /dashboard/business-development | 104, 101 | 95, 88 | 27 → 18 | 6 → 5 |
| /dashboard/enquiries (control) | 92, 84 | 102, 89 | 19 → 19 | 8 → 8 |
| /dashboard/invoices (control) | 87, 89 | 93, 92 | 15 → 15 | 6 → 6 |

### Round 2: r3 (before) vs r5 (final)

| Page | Total ms, A runs | Total ms, B runs | SQL | RLS tx | HTML KB (raw) |
|---|---|---|---|---|---|
| /dashboard/business-development | 148, 128 | 117, 125 | 27 → 18 | 6 → 5 | 194 → 214 |
| /dashboard/companies | 97, 94 | 101, 86 | 15 → 12 | 6 → 5 | 194 → 203 |
| /dashboard/enquiries | 98, 85 | 88, 81 | 19 → 14 | 8 → 6 | 189 → 201 |
| /dashboard/quotations | 80, 95 | 84, 75 | 15 → 12 | 6 → 5 | 181 → 189 |
| /dashboard/work | 91, 79 | 81, 77 | 15 → 12 | 6 → 5 | 181 → 190 |
| /dashboard/invoices | 83, 85 | 96, 67 | 15 → 12 | 6 → 5 | 182 → 192 |
| /dashboard/payments | 75, 78 | 88, 74 | 17 → 13 | 8 → 6 | 180 → 187 |
| /dashboard/weekly | 352, 300 | 365, 307 | 40 → 27 | 7 → 6 | 396 → 526 |

**Reading:**
- Statement and transaction counts fell on every affected page, identically in both runs (repeatable).
- Local times overlap between A and B (noise ±15%), so no local speed claim is made.
- At an assumed 5–20 ms per round trip, the production saving would be roughly 15–60 ms (list pages) to 45–260 ms (BD dashboard, Weekly) per page view. That is an estimate, **not a measurement**.

### Compressed transfer size (second request of each page)

| Page | Build | Raw | gzip | brotli |
|---|---|---|---|---|
| BD dashboard | r4 first request / later requests | 198,955 / 218,782 | 22,416 / 27,869 | 16,632 / 16,812 |
| Weekly MIS | r3 → r5 | 405,066 → 538,899 | 38,853 → 47,959 | 23,702 → 24,689 |
| Enquiries | r3 → r5 | 193,258 → 206,069 | 25,089 → 27,312 | 16,487 → 16,671 |
| Income (memoised earlier, unchanged) | r3 | 596,529 | 54,919 | 26,751 |

The raw growth is duplicated content in the RSC shell chunk (finding A in `MEPTOR-NEW-ISSUES-AND-FIXES.md`).

### Customise → Save (browser, r4)

`refresh-check.mjs`: hide "At a glance" → updated in 1,211 ms; show again → 913 ms. Both directions are correct. Earlier round (before the memo work): 5.3–6.0 s; after the memo work: 2.1–2.9 s on a busier machine.

## Not measured

- Production/staging timings, Core Web Vitals (LCP/INP/CLS) and memory over repeated navigation.
- BD pages with realistic BD data volume (no BD rows in the perf copy; the BD seeder needs fixing first).

## Reproducing

```
node .data/perf-tools/perf-env.mjs pnpm exec next build          # PERF_DIST=.next-perf-rN; revert tsconfig.json afterwards
MSYS_NO_PATHCONV=1 PERF_PAGES=/dashboard,/dashboard/business-development node .data/perf-tools/ab-builds.mjs .next-perf-r3 .next-perf-r5 <scratch>/ab 7
node .data/perf-tools/verify-hidden.mjs                           # against a running perf server on :3020
node .data/perf-tools/layout-check.mjs <screenshot-dir>
```

---

## Phase 2 (16 Dec 2026)

Existing improvements re-checked in code (request memo, `bdRead`, dashboard preferences memo): still correct, not repeated.

| Item | Measurement | Result |
|---|---|---|
| BD dashboard outstanding (`outstandingAsOf`) | Same inputs, old vs new, Vitest microbenchmark | 41×33: 0.4 → 0.2 ms · 1,000×1,500: 38.7 → 2.0 ms · 5,000×8,000: 963 → 3.4 ms (identical results). CPU-bound, so it holds in production too. |
| Dashboard save prefetches | Production build, seeded demo DB, `MIS_QUERY_LOG=1`, replayed each request | 10 requests: 6 × 0 SQL (static shell), 4 × 3–5 SQL (session, user, org, branding) = 18 of the 50 statements per save. Not changed. |
| Branding settings transaction (finding B) | Same trace | Still present: one identity/settings transaction per rendered route. Not changed (needs design). |
| Weekly MIS HTML duplication (finding A), Supabase round trips | — | Not re-measured; no change made. Production numbers still outstanding. |

Seeded data for future BD measurements: `.data/pglite-demo-seedcheck` (disposable, synthetic; demo admin `demo-admin@example.com`, local-only password in `.data/e2e-isolated/overflow-probe.mjs`).
---

## Session update (17 Dec 2026)

No new performance optimizations. Changes were defect fixes (payments prerender stability; navbar mobile tap target shrink-0) and E2E selector hardening. No benchmark regressions measured. Existing benchmark caveats remain (local PGlite, no staging/production measurement).
